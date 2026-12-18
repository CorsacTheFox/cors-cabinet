"""Background jobs: expiry, reminders, traffic, payment reconciliation, daily admin summary, broadcasts."""
import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from . import billing, kv, notify, platega
from .db import Session
from .models import Broadcast, NotificationLog, Payment, Setting, Subscription, Transaction, User
from .remnawave import panel

log = logging.getLogger("scheduler")
MSK = timezone(timedelta(hours=3))


async def once(s, user_id: int, kind: str, key: str) -> bool:
    """Reserve a notification slot; False if it was already sent."""
    res = await s.execute(insert(NotificationLog).values(user_id=user_id, kind=kind, key=key)
                          .on_conflict_do_nothing().returning(NotificationLog.id))
    await s.commit()
    return res.scalar() is not None


async def send(s, u: User, text: str, kb=None):
    ok = await notify.to_user(u, text, kb)
    if ok is False and not u.bot_blocked:
        u.bot_blocked = True
        await s.commit()


async def autopay_jobs():
    """Same rule as in Bedolaga: 3 days before the end renew from the balance; no money = only the usual reminders.
    Just-expired subscriptions are still picked up, so a short outage doesn't cut anyone off."""
    t = billing.now()
    async with Session() as s:
        ids = (await s.execute(select(Subscription.id, Subscription.user_id).where(
            Subscription.autopay, Subscription.is_trial.is_(False), Subscription.status != "disabled",
            Subscription.end_date > t - timedelta(hours=2), Subscription.end_date <= t + timedelta(days=3)))).all()
    for sid, uid in ids:
        async with Session() as s:  # own session: one failure must not affect the rest
            try:
                u, sub = await s.get(User, uid), await s.get(Subscription, sid)
                q = await billing.autopay_quote(s, u, sub) if u.status == "active" else None
                if q and q[1] and u.balance_kopeks >= q[1]:
                    await billing.buy_from_balance(s, uid, sub.tariff_id, q[0], expect_end=sub.end_date)
                    log.info("autopay: user %s renewed for %s days", uid, q[0])
            except Exception:
                log.exception("autopay failed for user %s", uid)


async def expiry_jobs():
    t = billing.now()
    async with Session() as s:
        subs = (await s.execute(select(Subscription, User).join(User, User.id == Subscription.user_id)
                                .where(Subscription.status == "active"))).all()
        for sub, u in subs:
            left = sub.end_date - t
            key = sub.end_date.isoformat()
            end = sub.end_date.astimezone(MSK).strftime("%d.%m.%Y %H:%M")
            if left <= timedelta(0):
                sub.status = "expired"
                await s.commit()
                # only fresh expiries: imported long-expired subs must not trigger a notice storm
                if left > timedelta(days=-2) and await once(s, u.id, "expired", key):
                    await send(s, u, f"⛔️ Подписка закончилась ({end} МСК). Продлите её, чтобы VPN снова заработал.",
                               notify.app_button("Продлить", "/tariffs"))
                continue
            if not u.notify_reminders:
                continue
            for kind, edge, txt in (("remind_1d", timedelta(days=1), "завтра"),
                                    ("remind_3d", timedelta(days=3), "через 3 дня")):
                if left <= edge:
                    if await once(s, u.id, kind, key):
                        await send(s, u, f"⏳ Подписка закончится {txt} — {end} МСК.",
                                   notify.app_button("Продлить", "/tariffs"))
                    break


async def traffic_jobs():
    async with Session() as s:
        rows = (await s.execute(select(Subscription, User).join(User, User.id == Subscription.user_id)
                                .where(Subscription.status == "active", User.panel_id.is_not(None)))).all()
        for sub, u in rows:
            try:
                pu = await panel.get_user(u.panel_id)
            except Exception as e:
                log.warning("panel read %s: %s", u.panel_id, e)
                continue
            if not pu:
                continue
            used = (pu.get("userTraffic") or {}).get("usedTrafficBytes") or pu.get("usedTrafficBytes") or 0
            sub.traffic_used_bytes = used
            sub.subscription_url = pu.get("subscriptionUrl") or sub.subscription_url
            await s.commit()
            if sub.traffic_limit_gb:
                pct = used / (sub.traffic_limit_gb * 1024 ** 3)
                month = billing.now().strftime("%Y-%m")
                if pct >= 1 and await once(s, u.id, "traffic_100", month):
                    await send(s, u, "📵 Трафик по подписке закончился.", notify.app_button())
                elif pct >= 0.8 and await once(s, u.id, "traffic_80", month):
                    await send(s, u, f"📶 Использовано {pct:.0%} трафика по подписке.")
            await asyncio.sleep(0.2)


async def reconcile_payments():
    t = billing.now()
    async with Session() as s:
        rows = (await s.scalars(select(Payment).where(
            Payment.provider == "platega", Payment.is_paid.is_(False), Payment.status == "PENDING",
            Payment.external_id.is_not(None), Payment.created_at < t - timedelta(minutes=2),
            Payment.created_at > t - timedelta(days=2)))).all()
        for p in rows:
            try:
                info = await platega.get(p.external_id)
            except Exception as e:
                log.warning("platega status %s: %s", p.external_id, e)
                continue
            st = str((info or {}).get("status", "")).upper()
            if st == "CONFIRMED":
                await billing.credit_payment(s, p.id)
                await notify.to_admins(f"ℹ️ Платёж #{p.id} подтверждён сверкой (callback не дошёл).")
            elif st in ("CANCELED", "CHARGEBACKED") or (info is None and p.created_at < t - timedelta(hours=3)):
                p.status = st or "CANCELED"
                await s.commit()


async def daily_summary():
    t = datetime.now(MSK)
    if t.hour != 9:
        return
    async with Session() as s:
        row = await s.get(Setting, "daily_summary_last")
        if row and row.value == t.strftime("%Y-%m-%d"):
            return
        await s.merge(Setting(key="daily_summary_last", value=t.strftime("%Y-%m-%d")))
        await s.commit()
        since = billing.now() - timedelta(days=1)
        income = await s.scalar(select(func.coalesce(func.sum(Transaction.amount_kopeks), 0))
                                .where(Transaction.type == "deposit", Transaction.created_at >= since))
        new_users = await s.scalar(select(func.count()).select_from(User).where(User.created_at >= since))
        active = await s.scalar(select(func.count()).select_from(Subscription).where(
            Subscription.status == "active", Subscription.end_date > billing.now()))
        expiring = await s.scalar(select(func.count()).select_from(Subscription).where(
            Subscription.status == "active", Subscription.end_date < billing.now() + timedelta(days=3)))
    await notify.to_admins(f"📊 <b>Сводка за сутки</b>\nПоступления: {billing.rub(income)}\nНовых пользователей: {new_users}\n"
                           f"Активных подписок: {active}\nИстекают в ближайшие 3 дня: {expiring}")


def broadcast_button(b: Broadcast):
    if not (b.button_text and b.button_url):
        return None
    from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo
    btn = (InlineKeyboardButton(text=b.button_text, web_app=WebAppInfo(url=b.button_url))
           if b.button_url.startswith(notify.settings.PUBLIC_URL) else
           InlineKeyboardButton(text=b.button_text, url=b.button_url))
    return InlineKeyboardMarkup(inline_keyboard=[[btn]])


async def run_broadcast(bid: int):
    async with Session() as s:
        b = await s.get(Broadcast, bid)
        if not b or b.status != "draft":
            return
        b.status = "sending"
        await s.commit()
        q = select(User).where(User.telegram_id.is_not(None), User.bot_blocked.is_(False), User.status == "active")
        act = select(Subscription.user_id).where(Subscription.status == "active", Subscription.end_date > billing.now())
        anysub = select(Subscription.user_id)
        if b.segment == "active":
            q = q.where(User.id.in_(act))
        elif b.segment == "expired":
            q = q.where(User.id.in_(anysub), User.id.not_in(act))
        elif b.segment == "no_sub":
            q = q.where(User.id.not_in(anysub))
        users = (await s.scalars(q)).all()
        kb = broadcast_button(b)
        for u in users:
            ok = await notify.to_user(u, b.text, kb, photo=b.photo_file_id)
            if ok:
                b.sent += 1
            else:
                b.failed += 1
                if ok is False:
                    u.bot_blocked = True
            if (b.sent + b.failed) % 20 == 0:
                await s.commit()
            await asyncio.sleep(0.05)  # ~20 msg/s, below Telegram's 30/s
        b.status, b.finished_at = "done", billing.now()
        await s.commit()
    await notify.to_admins(f"📣 Рассылка #{bid} завершена: доставлено {b.sent}, не доставлено {b.failed}.")


async def loop():
    tick = 0
    while True:
        for job, every in ((autopay_jobs, 1), (expiry_jobs, 1), (reconcile_payments, 1), (daily_summary, 1), (traffic_jobs, 3)):
            if tick % every == 0:
                try:
                    await job()
                except Exception:
                    log.exception("job %s failed", job.__name__)
        kv.gc()
        tick += 1
        await asyncio.sleep(600)
