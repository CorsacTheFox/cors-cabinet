import asyncio
import logging
from datetime import timedelta

from aiogram.exceptions import TelegramAPIError, TelegramBadRequest, TelegramForbiddenError
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import cast, func, or_, select, String
from sqlalchemy.ext.asyncio import AsyncSession

from .. import billing, notify, referral, scheduler
from ..db import get_session
from ..models import Broadcast, Payment, PromoGroup, ReferralEarning, Setting, Subscription, Tariff, Ticket, TicketMessage, Transaction, User
from ..remnawave import panel
from ..security import admin_user

log = logging.getLogger("admin")

def row(o) -> dict:
    return {c.key: getattr(o, c.key) for c in o.__table__.columns}


r = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(admin_user)])


@r.get("/stats")
async def stats(days: int = 30, s: AsyncSession = Depends(get_session)):
    now = billing.now()
    since = now - timedelta(days=days)
    day = func.date_trunc("day", Transaction.created_at)
    income = (await s.execute(select(day.label("d"), func.sum(Transaction.amount_kopeks))
                              .where(Transaction.type == "deposit", Transaction.created_at >= since)
                              .group_by("d").order_by("d"))).all()
    uday = func.date_trunc("day", User.created_at)
    signups = (await s.execute(select(uday.label("d"), func.count()).where(User.created_at >= since)
                               .group_by("d").order_by("d"))).all()
    active = await s.scalar(select(func.count()).select_from(Subscription)
                            .where(Subscription.status == "active", Subscription.end_date > now))
    by_tariff = (await s.execute(select(Tariff.name, func.count()).join(Subscription, Subscription.tariff_id == Tariff.id)
                                 .where(Subscription.status == "active", Subscription.end_date > now)
                                 .group_by(Tariff.name))).all()
    paid_users = await s.scalar(select(func.count(func.distinct(Transaction.user_id))).where(Transaction.type == "deposit"))
    return {
        "users_total": await s.scalar(select(func.count()).select_from(User)),
        "users_paid": paid_users,
        "active_subscriptions": active,
        "trials_active": await s.scalar(select(func.count()).select_from(Subscription).where(
            Subscription.is_trial, Subscription.status == "active", Subscription.end_date > now)),
        "expiring_3d": await s.scalar(select(func.count()).select_from(Subscription).where(
            Subscription.status == "active", Subscription.end_date < now + timedelta(days=3))),
        "income_period_kopeks": sum(x[1] for x in income),
        "balances_total_kopeks": await s.scalar(select(func.coalesce(func.sum(User.balance_kopeks), 0))),
        "open_tickets": await s.scalar(select(func.count()).select_from(Ticket).where(Ticket.status == "open")),
        "income_by_day": [{"date": d.date().isoformat(), "kopeks": v} for d, v in income],
        "signups_by_day": [{"date": d.date().isoformat(), "count": v} for d, v in signups],
        "active_by_tariff": [{"tariff": n, "count": c} for n, c in by_tariff],
    }


@r.get("/users")
async def users(q: str = "", page: int = 1, status: str = "", balance: str = "", s: AsyncSession = Depends(get_session)):
    st = select(User, Subscription).outerjoin(Subscription, Subscription.user_id == User.id)
    now = billing.now()
    live = (Subscription.status == "active") & (Subscription.end_date > now)
    st = st.where({"active": live & ~Subscription.is_trial, "trial": live & Subscription.is_trial,
                   "expired": Subscription.id.is_not(None) & ~live, "none": Subscription.id.is_(None),
                   "blocked": User.status != "active", "bot_blocked": User.bot_blocked}.get(status, True))
    st = st.where({"positive": User.balance_kopeks > 0, "zero": User.balance_kopeks == 0,
                   "negative": User.balance_kopeks < 0}.get(balance, True))
    if q:
        like = f"%{q.lower()}%"
        st = st.where(or_(func.lower(User.username).like(like), func.lower(User.email).like(like),
                          cast(User.telegram_id, String).like(like), cast(User.id, String) == q,
                          func.lower(User.first_name).like(like)))
    order = User.balance_kopeks.desc() if balance == "positive" else User.id.desc()
    rows = (await s.execute(st.order_by(order, User.id.desc()).offset((max(page, 1) - 1) * 50).limit(50))).all()
    return [{"id": u.id, "telegram_id": u.telegram_id, "username": u.username, "first_name": u.first_name,
             "email": u.email, "balance_kopeks": u.balance_kopeks, "status": u.status, "panel_id": u.panel_id,
             "created_at": u.created_at, "bot_blocked": u.bot_blocked, "promo_group_id": u.promo_group_id, "referred_by_id": u.referred_by_id, "allow_remnawave_writes": u.allow_remnawave_writes,
             "subscription": None if not sub else {"tariff_id": sub.tariff_id, "end_date": sub.end_date,
                                                   "status": sub.status, "is_trial": sub.is_trial}}
            for u, sub in rows]


class UserPatch(BaseModel):
    balance_delta_kopeks: int | None = None
    comment: str | None = None
    extend_days: int | None = None
    status: str | None = None
    allow_remnawave_writes: bool | None = None
    promo_group_id: int | None = None


@r.patch("/users/{uid}")
async def user_patch(uid: int, body: UserPatch, s: AsyncSession = Depends(get_session)):
    u = await billing.lock_user(s, uid)
    if not u:
        raise HTTPException(404)
    if body.balance_delta_kopeks:
        u.balance_kopeks += body.balance_delta_kopeks
        s.add(Transaction(user_id=u.id, type="manual", amount_kopeks=body.balance_delta_kopeks,
                          description=body.comment or "Корректировка администратором", completed_at=billing.now()))
    if body.promo_group_id is not None:
        if not await s.get(PromoGroup, body.promo_group_id):
            raise HTTPException(400, "unknown group")
        u.promo_group_id = body.promo_group_id
    if body.status in ("active", "blocked"):
        u.status = body.status
    if body.allow_remnawave_writes is not None:
        u.allow_remnawave_writes = body.allow_remnawave_writes
    if body.extend_days:
        sub = await s.scalar(select(Subscription).where(Subscription.user_id == u.id))
        if not sub:
            raise HTTPException(400, "user has no subscription")
        base = max(sub.end_date, billing.now())
        sub.end_date = base + timedelta(days=body.extend_days)
        sub.status = "active"
        await billing.push_to_panel(s, u, sub)
    await s.commit()
    return {"ok": True, "balance_kopeks": u.balance_kopeks}


@r.get("/users/{uid}/history")
async def user_history(uid: int, s: AsyncSession = Depends(get_session)):
    """Balance operations plus payments that were started but not paid (paid ones are already deposits)."""
    ops = (await s.scalars(select(Transaction).where(Transaction.user_id == uid).order_by(Transaction.created_at.desc()).limit(200))).all()
    unpaid = (await s.scalars(select(Payment).where(Payment.user_id == uid, Payment.is_paid.is_(False))
                              .order_by(Payment.created_at.desc()).limit(200))).all()
    rows = [{"id": f"t{t.id}", "type": t.type, "amount_kopeks": t.amount_kopeks, "description": t.description,
             "created_at": t.created_at} for t in ops]
    rows += [{"id": f"p{p.id}", "type": "payment", "amount_kopeks": p.amount_kopeks, "status": p.status,
              "created_at": p.created_at} for p in unpaid]
    return sorted(rows, key=lambda x: x["created_at"], reverse=True)[:200]


@r.get("/users/{uid}/card")
async def user_card(uid: int, s: AsyncSession = Depends(get_session)):
    """Everything about one user for the admin sheet; panel data is best effort."""
    u = await s.get(User, uid)
    if not u:
        raise HTTPException(404)
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == uid))
    tariff = await s.get(Tariff, sub.tariff_id) if sub and sub.tariff_id else None
    ref = await s.get(User, u.referred_by_id) if u.referred_by_id else None
    group = await s.get(PromoGroup, u.promo_group_id) if u.promo_group_id else None
    sums = dict((await s.execute(select(Transaction.type, func.sum(func.abs(Transaction.amount_kopeks)))
                                 .where(Transaction.user_id == uid).group_by(Transaction.type))).all())
    card = {
        "id": u.id, "telegram_id": u.telegram_id, "username": u.username, "first_name": u.first_name,
        "last_name": u.last_name, "email": u.email, "email_verified": u.email_verified, "google": bool(u.google_id),
        "password": bool(u.password_hash), "language": u.language, "status": u.status, "bot_blocked": u.bot_blocked,
        "created_at": u.created_at, "last_activity": u.last_activity, "panel_id": u.panel_id,
        "remnawave_uuid": u.remnawave_uuid, "balance_kopeks": u.balance_kopeks, "referral_code": u.referral_code,
        "referred_by": ref and {"id": ref.id, "name": ("@" + ref.username) if ref.username else ref.first_name or ref.email},
        "referrals": await s.scalar(select(func.count()).select_from(User).where(User.referred_by_id == uid)),
        "promo_group": group.name if group else None, "notify_reminders": u.notify_reminders,
        "deposited_kopeks": sums.get("deposit", 0), "spent_kopeks": sums.get("subscription_payment", 0),
        "referral_earned_kopeks": sums.get("referral_reward", 0),
        "subscription": sub and {"tariff": tariff.name if tariff else None, "status": sub.status, "is_trial": sub.is_trial,
                                 "start_date": sub.start_date, "end_date": sub.end_date, "device_limit": sub.device_limit,
                                 "traffic_limit_gb": sub.traffic_limit_gb, "autopay": sub.autopay,
                                 "subscription_url": sub.subscription_url},
        "panel": None, "devices": None,
    }
    if u.panel_id:
        try:
            pu, devs = await asyncio.gather(panel.get_user(u.panel_id), panel.devices(u.panel_id))
            t = (pu or {}).get("userTraffic") or {}
            card["panel"] = pu and {"status": pu.get("status"), "used_bytes": t.get("usedTrafficBytes") or 0,
                                    "lifetime_bytes": t.get("lifetimeUsedTrafficBytes"), "online_at": t.get("onlineAt"),
                                    "device_limit": pu.get("hwidDeviceLimit"), "user_agent": pu.get("subLastUserAgent")}
            card["devices"] = [{"hwid": d["hwid"], "platform": d.get("platform"), "model": d.get("deviceModel"),
                                "os": d.get("osVersion"), "app": (d.get("userAgent") or "").split("/")[0],
                                "created_at": d.get("createdAt"), "last_seen": d.get("updatedAt")} for d in devs]
        except Exception as e:
            log.warning("panel card for user %s: %s", uid, e)
    return card


@r.delete("/users/{uid}/devices/{hwid}")
async def user_device_delete(uid: int, hwid: str, s: AsyncSession = Depends(get_session)):
    u = await s.get(User, uid)
    if not u or not u.panel_id:
        raise HTTPException(404)
    await panel.delete_device(u.panel_id, hwid)
    return {"ok": True}


# ---------- tariffs ----------
class TariffIn(BaseModel):
    name: str
    description: str | None = None
    prices: dict[str, int]
    traffic_gb: int = 0
    device_limit: int = 5
    squads: list[str] = []
    is_active: bool = True
    trial_available: bool = False
    trial_days: int = 3
    sort: int = 0


@r.get("/squads")
async def squads():
    try:
        return await panel.squads()
    except Exception:
        log.exception("squads list failed")
        raise HTTPException(502, "panel unavailable")


@r.get("/tariffs")
async def tariffs(s: AsyncSession = Depends(get_session)):
    return [row(t) for t in (await s.scalars(select(Tariff).order_by(Tariff.sort, Tariff.id))).all()]


@r.post("/tariffs")
async def tariff_create(body: TariffIn, s: AsyncSession = Depends(get_session)):
    t = Tariff(**body.model_dump())
    s.add(t)
    await s.commit()
    return row(t)


@r.put("/tariffs/{tid}")
async def tariff_update(tid: int, body: TariffIn, s: AsyncSession = Depends(get_session)):
    t = await s.get(Tariff, tid)
    if not t:
        raise HTTPException(404)
    for k, v in body.model_dump().items():
        setattr(t, k, v)
    await s.commit()
    return row(t)


# ---------- promo groups and referral rules ----------
class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    discounts: dict[str, int] = {}


def _discounts(d: dict[str, int]) -> dict[str, int]:
    if any(not k.isdigit() or not 0 <= v <= 100 for k, v in d.items()):
        raise HTTPException(400, "bad discounts")
    return {k: v for k, v in d.items() if v}


@r.get("/promo-groups")
async def promo_groups(s: AsyncSession = Depends(get_session)):
    default = await s.scalar(select(PromoGroup.id).where(PromoGroup.is_default).limit(1))
    n: dict = {}
    for gid, c in (await s.execute(select(User.promo_group_id, func.count()).group_by(User.promo_group_id))).all():
        n[gid or default] = n.get(gid or default, 0) + c
    return [{**row(g), "users": n.get(g.id, 0)} for g in (await s.scalars(select(PromoGroup).order_by(PromoGroup.id))).all()]


@r.post("/promo-groups")
async def promo_group_create(body: GroupIn, s: AsyncSession = Depends(get_session)):
    if await s.scalar(select(PromoGroup.id).where(PromoGroup.name == body.name)):
        raise HTTPException(409, "name taken")
    s.add(PromoGroup(name=body.name, discounts=_discounts(body.discounts)))
    await s.commit()
    return {"ok": True}


@r.put("/promo-groups/{gid}")
async def promo_group_update(gid: int, body: GroupIn, s: AsyncSession = Depends(get_session)):
    g = await s.get(PromoGroup, gid)
    if not g:
        raise HTTPException(404)
    if await s.scalar(select(PromoGroup.id).where(PromoGroup.name == body.name, PromoGroup.id != gid)):
        raise HTTPException(409, "name taken")
    g.name, g.discounts = body.name, _discounts(body.discounts)
    await s.commit()
    return {"ok": True}


class ReferralRules(BaseModel):
    enabled: bool
    percent: int = Field(ge=0, le=100)
    min_topup_kopeks: int = Field(ge=0)
    friend_bonus_kopeks: int = Field(ge=0)
    inviter_bonus_kopeks: int = Field(ge=0)


@r.get("/referral")
async def referral_get(s: AsyncSession = Depends(get_session)):
    top = (await s.execute(select(User, func.count(func.distinct(ReferralEarning.referral_id)), func.sum(ReferralEarning.amount_kopeks))
                           .join(ReferralEarning, ReferralEarning.user_id == User.id).group_by(User.id)
                           .order_by(func.sum(ReferralEarning.amount_kopeks).desc()).limit(10))).all()
    return {"rules": await referral.rules(s),
            "invited": await s.scalar(select(func.count()).select_from(User).where(User.referred_by_id.is_not(None))),
            "paid_kopeks": int(await s.scalar(select(func.coalesce(func.sum(ReferralEarning.amount_kopeks), 0)))),
            "top": [{"user": notify.who(u), "friends": n, "earned_kopeks": int(k)} for u, n, k in top]}


@r.put("/referral")
async def referral_put(body: ReferralRules, s: AsyncSession = Depends(get_session)):
    await s.merge(Setting(key="referral", value=body.model_dump()))
    await s.commit()
    return {"ok": True}


# ---------- payments ----------
@r.get("/payments")
async def payments(page: int = 1, s: AsyncSession = Depends(get_session)):
    rows = (await s.execute(select(Payment, User).join(User, User.id == Payment.user_id)
                            .order_by(Payment.id.desc()).offset((page - 1) * 50).limit(50))).all()
    return [{"id": p.id, "user": notify.who(u), "user_id": u.id, "amount_kopeks": p.amount_kopeks,
             "status": p.status, "is_paid": p.is_paid, "created_at": p.created_at, "paid_at": p.paid_at,
             "external_id": p.external_id} for p, u in rows]


# ---------- support ----------
@r.get("/tickets")
async def tickets(status: str = "open", s: AsyncSession = Depends(get_session)):
    st = select(Ticket, User).join(User, User.id == Ticket.user_id)
    if status != "all":
        st = st.where(Ticket.status == status)
    rows = (await s.execute(st.order_by(Ticket.updated_at.desc()).limit(100))).all()
    return [{"id": t.id, "title": t.title, "status": t.status, "user": notify.who(u), "updated_at": t.updated_at}
            for t, u in rows]


@r.get("/tickets/{tid}")
async def ticket(tid: int, s: AsyncSession = Depends(get_session)):
    t = await s.get(Ticket, tid)
    if not t:
        raise HTTPException(404)
    u = await s.get(User, t.user_id)
    msgs = (await s.scalars(select(TicketMessage).where(TicketMessage.ticket_id == tid).order_by(TicketMessage.id))).all()
    return {"id": t.id, "title": t.title, "status": t.status, "user": notify.who(u), "user_id": u.id,
            "messages": [{"from_admin": m.is_from_admin, "text": m.text, "created_at": m.created_at} for m in msgs]}


@r.post("/tickets/{tid}/reply")
async def ticket_reply(tid: int, body: dict, s: AsyncSession = Depends(get_session)):
    t = await s.get(Ticket, tid)
    if not t:
        raise HTTPException(404)
    text = (body.get("text") or "").strip()
    if text:
        s.add(TicketMessage(ticket_id=t.id, is_from_admin=True, text=text))
        t.status = "answered"
    if body.get("close"):
        t.status, t.closed_at = "closed", billing.now()
    await s.commit()
    if text:
        u = await s.get(User, t.user_id)
        await notify.to_user(u, f"💬 <b>Ответ поддержки</b> (обращение #{t.id}):\n\n{notify.esc(text)}",
                             notify.app_button("Открыть обращение", f"/support/{t.id}"))
    return {"ok": True}


# ---------- broadcasts ----------
class BroadcastIn(BaseModel):
    text: str
    segment: str = "all"
    button_text: str | None = None
    button_url: str | None = None
    photo_file_id: str | None = None
    dry_run: bool = False


@r.post("/broadcasts")
async def broadcast(body: BroadcastIn, bg: BackgroundTasks, me: User = Depends(admin_user), s: AsyncSession = Depends(get_session)):
    if body.segment not in ("all", "active", "expired", "no_sub"):
        raise HTTPException(400, "bad segment")
    b = Broadcast(**body.model_dump(exclude={"dry_run"}))
    if body.dry_run:  # exactly the same message, only to the admin who asked
        if not notify.bot:
            raise HTTPException(400, "Бот не настроен.")
        try:
            await notify.bot.send_message(me.telegram_id, body.text, reply_markup=scheduler.broadcast_button(b), disable_web_page_preview=True)
        except TelegramForbiddenError:
            raise HTTPException(400, "Бот не может вам написать. Нажмите в нём «Старт» и повторите.")
        except TelegramBadRequest as e:
            raise HTTPException(400, f"Telegram не принял сообщение: {e.message}")
        except TelegramAPIError:
            raise HTTPException(400, "Telegram не ответил. Попробуйте ещё раз.")
        return {"preview": True}
    s.add(b)
    await s.commit()
    bg.add_task(scheduler.run_broadcast, b.id)
    return {"id": b.id}


@r.get("/broadcasts")
async def broadcasts(s: AsyncSession = Depends(get_session)):
    return [row(b) for b in (await s.scalars(select(Broadcast).order_by(Broadcast.id.desc()).limit(50))).all()]


# ---------- settings (instructions etc.) ----------
@r.put("/settings/{key}")
async def setting_put(key: str, body: dict, s: AsyncSession = Depends(get_session)):
    if key not in ("instructions", "legal_terms", "legal_privacy"):
        raise HTTPException(400, "unknown setting")
    if key.startswith("legal_") and not str(body.get("value") or "").strip():
        raise HTTPException(400, "empty document")
    await s.merge(Setting(key=key, value=body.get("value")))
    await s.commit()
    return {"ok": True}
