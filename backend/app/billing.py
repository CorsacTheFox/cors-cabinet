"""Money and subscriptions: buying from balance, trials, crediting payments, pushing state to Remnawave."""
import logging
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from . import notify, referral
from .config import settings
from .models import Payment, PromoGroup, Subscription, Tariff, Transaction, User
from .remnawave import panel

log = logging.getLogger("billing")


def now():
    return datetime.now(timezone.utc)


def rub(k: int) -> str:
    v = k / 100
    return (f"{v:,.0f}" if v == int(v) else f"{v:,.2f}").replace(",", " ") + " ₽"


async def lock_user(s: AsyncSession, user_id: int) -> User:
    return await s.scalar(select(User).where(User.id == user_id).with_for_update()
                          .execution_options(populate_existing=True))


async def promo_group(s: AsyncSession, user: User) -> PromoGroup | None:
    g = await s.get(PromoGroup, user.promo_group_id) if user.promo_group_id else None
    return g or await s.scalar(select(PromoGroup).where(PromoGroup.is_default).limit(1))


def price_for(tariff: Tariff, days: int, group: PromoGroup | None) -> tuple[int | None, int]:
    """(price with the group discount, percent); rounding as in Bedolaga."""
    full = (tariff.prices or {}).get(str(days))
    if full is None:
        return None, 0
    pct = max(0, min(100, int(((group.discounts if group else None) or {}).get(str(days), 0))))
    return full - full * pct // 100, pct


async def autopay_quote(s: AsyncSession, user: User, sub: Subscription) -> tuple[int, int] | None:
    """(days, price) of the next automatic renewal, None if the tariff can't be renewed."""
    tariff = await s.get(Tariff, sub.tariff_id) if sub.tariff_id else None
    if not tariff or not tariff.is_active or not tariff.prices:
        return None
    days = sub.autopay_days if str(sub.autopay_days) in tariff.prices else min(int(d) for d in tariff.prices)
    return days, price_for(tariff, days, await promo_group(s, user))[0]


async def push_to_panel(s: AsyncSession, user: User, sub: Subscription):
    """Make Remnawave match our subscription. In TEST_MODE only for users explicitly allowed."""
    if settings.TEST_MODE and not user.allow_remnawave_writes:
        log.info("TEST_MODE: skip panel write for user %s", user.id)
        return
    fields = {"status": "ACTIVE" if sub.end_date > now() else "EXPIRED",
              "expireAt": sub.end_date.isoformat(),
              "trafficLimitBytes": (sub.traffic_limit_gb or 0) * 1024 ** 3,
              "hwidDeviceLimit": sub.device_limit,
              "activeInternalSquads": sub.squads or []}
    pu = await panel.get_user(user.panel_id) if user.panel_id else None
    if pu:
        pu = await panel.update_user(user.panel_id, **fields)
    else:
        pu = await panel.create_user(
            username=f"user_{user.telegram_id}" if user.telegram_id else f"cab_{user.id}",
            expire_at=sub.end_date, traffic_gb=sub.traffic_limit_gb or 0, device_limit=sub.device_limit,
            squads=sub.squads or [], telegram_id=user.telegram_id, email=user.email,
            description=f"Cabinet user #{user.id}")
        user.panel_id = pu.get("id")
    user.remnawave_uuid = pu.get("uuid") or user.remnawave_uuid
    sub.subscription_url = pu.get("subscriptionUrl") or sub.subscription_url
    sub.remnawave_short_uuid = pu.get("shortUuid") or sub.remnawave_short_uuid


def _apply(sub: Subscription | None, user: User, tariff: Tariff, days: int, trial: bool) -> Subscription:
    t = now()
    if sub is None:
        sub = Subscription(user_id=user.id, start_date=t, end_date=t)
    # same tariff and still active -> extend; otherwise start fresh from now
    base = sub.end_date if (sub.tariff_id == tariff.id and sub.end_date and sub.end_date > t) else t
    if base == t:
        sub.start_date = t
    sub.end_date = base + timedelta(days=days)
    sub.tariff_id = tariff.id
    sub.status = "active"
    sub.is_trial = trial
    sub.traffic_limit_gb = tariff.traffic_gb
    sub.device_limit = tariff.device_limit
    sub.squads = list(tariff.squads or [])
    return sub


async def buy_from_balance(s: AsyncSession, user_id: int, tariff_id: int, days: int,
                           expect_end: datetime | None = None) -> Subscription:
    """expect_end is set by autopay: if the user renewed by hand meanwhile, do not charge again."""
    user = await lock_user(s, user_id)
    tariff = await s.get(Tariff, tariff_id)
    if not tariff or not tariff.is_active:
        raise HTTPException(404, "tariff not found")
    price, _ = price_for(tariff, days, await promo_group(s, user))
    if price is None:
        raise HTTPException(400, "period not available")
    if user.balance_kopeks < price:
        raise HTTPException(402, "insufficient balance")
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == user.id)
                         .execution_options(populate_existing=True))
    if expect_end and sub.end_date != expect_end:
        raise HTTPException(409, "already renewed")
    user.balance_kopeks -= price
    s.add(Transaction(user_id=user.id, type="subscription_payment", amount_kopeks=-price,
                      description=f"{'Автопродление: ' if expect_end else ''}{tariff.name}, {days} дн.", completed_at=now()))
    sub = _apply(sub, user, tariff, days, trial=False)
    s.add(sub)
    await s.flush()
    try:
        await push_to_panel(s, user, sub)
    except Exception as e:
        log.exception("panel push failed for user %s", user.id)
        await notify.to_admins(f"⚠️ Не удалось обновить Remnawave для {notify.who(user)}: {notify.esc(e)}\n"
                               f"Подписка в кабинете продлена, нужна ручная проверка.")
    await s.commit()
    await notify.to_user(user, f"✅ Подписка «{notify.esc(tariff.name)}» активна до "
                               f"<b>{sub.end_date.astimezone(timezone(timedelta(hours=3))):%d.%m.%Y %H:%M}</b> (МСК).",
                         notify.app_button())
    await notify.to_admins(f"💳 Покупка: {notify.who(user)}\n{notify.esc(tariff.name)}, {days} дн. — {rub(price)}")
    return sub


async def start_trial(s: AsyncSession, user_id: int, tariff_id: int) -> Subscription:
    user = await lock_user(s, user_id)
    tariff = await s.get(Tariff, tariff_id)
    if not tariff or not tariff.is_active or not tariff.trial_available:
        raise HTTPException(400, "trial not available")
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == user.id))
    if user.trial_used or sub is not None:
        raise HTTPException(409, "trial already used")
    user.trial_used = True
    sub = _apply(None, user, tariff, tariff.trial_days, trial=True)
    s.add(sub)
    await s.flush()
    await push_to_panel(s, user, sub)
    await s.commit()
    await notify.to_admins(f"🎁 Пробный период: {notify.who(user)} ({notify.esc(tariff.name)}, {tariff.trial_days} дн.)")
    return sub


async def credit_payment(s: AsyncSession, payment_id: int, callback: dict | None = None) -> bool:
    """Idempotent: credits a confirmed payment once, then runs the deferred purchase if any."""
    # populate_existing: the caller may hold a copy read before the lock, and a stale is_paid would credit twice
    p = await s.scalar(select(Payment).where(Payment.id == payment_id).with_for_update()
                       .execution_options(populate_existing=True))
    if not p or p.is_paid:
        return False
    user = await lock_user(s, p.user_id)
    p.is_paid, p.status, p.paid_at = True, "CONFIRMED", now()
    if callback is not None:
        p.callback_payload = callback
    tx = Transaction(user_id=user.id, type="deposit", amount_kopeks=p.amount_kopeks, payment_method=p.provider,
                     external_id=p.external_id, description="Пополнение через Platega (СБП)", completed_at=now())
    s.add(tx)
    await s.flush()
    p.transaction_id = tx.id
    user.balance_kopeks += p.amount_kopeks
    bonuses = await referral.reward(s, user, p.amount_kopeks, now())
    await s.commit()
    await notify.to_user(user, f"💰 Баланс пополнен на <b>{rub(p.amount_kopeks)}</b>.")
    await notify.to_admins(f"💰 Оплата {rub(p.amount_kopeks)} — {notify.who(user)}")
    for to, k, why in bonuses:
        await notify.to_user(to, f"🎁 Бонус <b>{rub(k)}</b> {why}. Деньги уже на балансе.", notify.app_button())
    want = (p.payload or {}).get("buy")
    if want:
        try:
            await buy_from_balance(s, user.id, int(want["tariff_id"]), int(want["days"]))
        except HTTPException as e:
            await s.rollback()
            log.warning("deferred purchase failed for payment %s: %s", p.id, e.detail)
            await notify.to_user(user, "Деньги зачислены на баланс, но автоматически оформить подписку не вышло. "
                                       "Откройте кабинет и купите тариф с баланса.", notify.app_button())
    return True
