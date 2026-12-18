import asyncio
import json
import logging
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .. import billing, kv, notify, platega, referral
from ..config import settings
from ..db import Session, get_session
from ..models import LegalConsent, Payment, ReferralEarning, Setting, Subscription, Tariff, Ticket, TicketMessage, Transaction, User
from ..remnawave import panel
from ..security import current_user, is_admin

log = logging.getLogger("user")
r = APIRouter(prefix="/api", tags=["user"])

MIN_TOPUP = 100        # 1 ₽, same limit as in Bedolaga
MAX_TOPUP = 5000000    # 50 000 ₽, same limit as in Bedolaga


def sub_out(sub: Subscription | None, tariff_name: str | None = None) -> dict | None:
    if not sub:
        return None
    return {"id": sub.id, "status": "active" if sub.end_date > billing.now() and sub.status == "active" else "expired",
            "tariff_id": sub.tariff_id, "tariff_name": tariff_name, "is_trial": sub.is_trial,
            "start_date": sub.start_date, "end_date": sub.end_date, "traffic_limit_gb": sub.traffic_limit_gb,
            "traffic_used_bytes": sub.traffic_used_bytes, "device_limit": sub.device_limit,
            "subscription_url": sub.subscription_url}


# ---------- legal documents ----------
DOCS = ("terms", "privacy")


async def accepted(s: AsyncSession, uid: int) -> bool:
    n = await s.scalar(select(func.count()).select_from(LegalConsent)
                       .where(LegalConsent.user_id == uid, LegalConsent.document.in_(DOCS)))
    return n == len(DOCS)


async def consented(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)) -> User:
    if not await accepted(s, u.id):
        raise HTTPException(403, "terms not accepted")
    return u


@r.get("/legal/{doc}")
async def legal(doc: str, s: AsyncSession = Depends(get_session)):
    row = await s.get(Setting, f"legal_{doc}") if doc in DOCS else None
    if not row:
        raise HTTPException(404)
    return {"text": row.value}


@r.post("/legal/accept")
async def legal_accept(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    for d in DOCS:
        await s.execute(insert(LegalConsent).values(user_id=u.id, document=d, source="cabinet").on_conflict_do_nothing())
    await s.commit()
    return {"ok": True}


# ---------- dashboard data ----------
async def traffic_info(u: User) -> dict | None:
    if not u.panel_id:
        return None
    key = f"traffic:{u.id}"
    if (hit := kv.get(key)) is None:
        try:
            pu, daily = await asyncio.gather(panel.get_user(u.panel_id), panel.daily_traffic(u.panel_id, 30))
        except Exception as e:
            log.warning("traffic for user %s: %s", u.id, e)
            return None
        t = (pu or {}).get("userTraffic") or {}
        hit = {"daily": daily[-14:], "month_bytes": sum(x["bytes"] for x in daily),
               "used_bytes": t.get("usedTrafficBytes") or 0, "online_at": t.get("onlineAt")}
        kv.put(key, hit, 120)
    return hit


async def servers_info() -> list | None:
    """Exit countries only: no node names or addresses leave the server."""
    if (hit := kv.get("servers")) is None:
        try:
            async with httpx.AsyncClient(timeout=4) as c:
                resp = await c.get(settings.NODE_LOAD_URL)
                resp.raise_for_status()
                nodes = resp.json()["nodes"]
        except Exception as e:
            log.warning("node-load: %s", e)
            return None
        by: dict[str, list] = {}
        for n in nodes:
            if n["country"] != "RU":  # RU nodes are entries, not locations
                by.setdefault(n["country"], []).append(n)
        hit = []
        for cc, ns in sorted(by.items()):
            up = [n["load"] for n in ns if n["online"]]
            hit.append({"country": cc, "online": bool(up), "load": round(sum(up) / len(up)) if up else None})
        kv.put("servers", hit, 30)
    return hit


@r.get("/overview")
async def overview(u: User = Depends(current_user)):
    traffic, servers = await asyncio.gather(traffic_info(u), servers_info())
    return {"traffic": traffic, "servers": servers}


@r.get("/me")
async def me(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == u.id))
    tname = (await s.get(Tariff, sub.tariff_id)).name if sub and sub.tariff_id else None
    group = await billing.promo_group(s, u)
    quote = await billing.autopay_quote(s, u, sub) if sub and not sub.is_trial else None
    return {"id": u.id, "test_mode": settings.TEST_MODE,
            "autopay": {"on": sub.autopay, "days": quote[0], "price_kopeks": quote[1]} if quote else None, "telegram_id": u.telegram_id, "username": u.username, "first_name": u.first_name,
            "email": u.email, "email_verified": u.email_verified, "has_password": bool(u.password_hash),
            "google_linked": bool(u.google_id), "balance_kopeks": u.balance_kopeks,
            "notify_reminders": u.notify_reminders, "trial_available": not u.trial_used and sub is None,
            "promo_group": {"name": group.name, "max_discount": max([0, *group.discounts.values()])} if group and not group.is_default else None,
            "is_admin": is_admin(u), "terms_accepted": await accepted(s, u.id), "subscription": sub_out(sub, tname)}


@r.patch("/me")
async def me_update(body: dict, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    if "notify_reminders" in body:
        u = await s.get(User, u.id)
        u.notify_reminders = bool(body["notify_reminders"])
        await s.commit()
    if "autopay" in body:
        sub = await s.scalar(select(Subscription).where(Subscription.user_id == u.id))
        if not sub or sub.is_trial:
            raise HTTPException(400, "no subscription")
        sub.autopay = bool(body["autopay"])
        await s.commit()
    return {"ok": True}


@r.get("/tariffs")
async def tariffs(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    group = await billing.promo_group(s, u)

    def period(t: Tariff, d: str) -> dict:
        price, pct = billing.price_for(t, int(d), group)
        return {"days": int(d), "price_kopeks": price, "full_price_kopeks": t.prices[d], "discount_percent": pct}
    rows = (await s.scalars(select(Tariff).where(Tariff.is_active).order_by(Tariff.sort, Tariff.id))).all()
    return [{"id": t.id, "name": t.name, "description": t.description, "traffic_gb": t.traffic_gb,
             "device_limit": t.device_limit, "trial_available": t.trial_available, "trial_days": t.trial_days,
             "periods": sorted([period(t, d) for d in (t.prices or {})], key=lambda x: x["days"])} for t in rows]


# ---------- referral programme ----------
@r.get("/referral")
async def my_referral(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    r_ = await referral.rules(s)
    if not r_["enabled"]:
        return {"enabled": False}
    code = await referral.code_of(s, u.id)
    earned = select(ReferralEarning.referral_id, func.sum(ReferralEarning.amount_kopeks).label("k")).where(
        ReferralEarning.user_id == u.id).group_by(ReferralEarning.referral_id).subquery()
    rows = (await s.execute(select(User, earned.c.k).outerjoin(earned, earned.c.referral_id == User.id)
                            .where(User.referred_by_id == u.id).order_by(User.created_at.desc()))).all()
    total = await s.scalar(select(func.coalesce(func.sum(ReferralEarning.amount_kopeks), 0)).where(ReferralEarning.user_id == u.id))
    b = await notify.bot.me() if notify.bot else None
    return {"enabled": True, "percent": u.referral_percent if u.referral_percent is not None else r_["percent"],
            "min_topup_kopeks": r_["min_topup_kopeks"], "friend_bonus_kopeks": r_["friend_bonus_kopeks"],
            "inviter_bonus_kopeks": r_["inviter_bonus_kopeks"], "earned_kopeks": int(total),
            "bot_link": f"https://t.me/{b.username}?start={code}" if b else None,
            "web_link": f"{settings.PUBLIC_URL.rstrip('/')}/?ref={code}",
            "friends": [{"id": f.id, "name": f.first_name or "Новый пользователь", "joined_at": f.created_at,
                         "earned_kopeks": int(k or 0)} for f, k in rows]}


# ---------- payments ----------
async def create_payment(s: AsyncSession, u: User, amount: int, payload: dict | None) -> dict:
    if not settings.PLATEGA_MERCHANT_ID:
        raise HTTPException(503, "payments disabled")
    amount = max(amount, MIN_TOPUP)
    if amount > MAX_TOPUP:
        raise HTTPException(400, "amount too large")
    p = Payment(user_id=u.id, provider="platega", amount_kopeks=amount, payload=payload or {})
    s.add(p)
    await s.flush()
    base = settings.PUBLIC_URL.rstrip("/")
    try:
        res = await platega.create(amount_kopeks=amount, method=2, description=f"Пополнение баланса #{u.id}",
                                   payload=f"cab:{p.id}", user_id=u.id,
                                   user_name=u.username or u.email or f"user{u.id}",
                                   return_url=f"{base}/payment/success?p={p.id}", failed_url=f"{base}/payment/failed?p={p.id}")
    except Exception as e:
        log.exception("platega create failed")
        await s.rollback()
        raise HTTPException(502, "payment provider error")
    p.external_id = str(res.get("transactionId") or res.get("id") or "")
    p.redirect_url = res.get("redirect") or res.get("url")
    await s.commit()
    return {"payment_id": p.id, "payment_url": p.redirect_url, "amount_kopeks": amount}


class TopUp(BaseModel):
    amount_kopeks: int = Field(gt=0)


@r.post("/balance/topup")
async def topup(body: TopUp, u: User = Depends(consented), s: AsyncSession = Depends(get_session)):
    return await create_payment(s, u, body.amount_kopeks, None)


class Buy(BaseModel):
    tariff_id: int
    days: int


@r.post("/subscription/buy")
async def buy(body: Buy, u: User = Depends(consented), s: AsyncSession = Depends(get_session)):
    t = await s.get(Tariff, body.tariff_id)
    if not t or not t.is_active or str(body.days) not in (t.prices or {}):
        raise HTTPException(400, "tariff/period not available")
    fresh = await s.get(User, u.id)
    price, _ = billing.price_for(t, body.days, await billing.promo_group(s, fresh))
    if fresh.balance_kopeks >= price:
        sub = await billing.buy_from_balance(s, u.id, t.id, body.days)
        return {"status": "paid", "subscription": sub_out(sub, t.name)}
    # not enough: pay the difference, purchase runs automatically after confirmation
    pay = await create_payment(s, fresh, price - fresh.balance_kopeks, {"buy": {"tariff_id": t.id, "days": body.days}})
    return {"status": "payment_required", **pay}


@r.post("/subscription/trial")
async def trial(body: dict, u: User = Depends(consented), s: AsyncSession = Depends(get_session)):
    sub = await billing.start_trial(s, u.id, int(body.get("tariff_id", 0)))
    return {"subscription": sub_out(sub)}


@r.get("/payments/{pid}")
async def payment_status(pid: int, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    p = await s.get(Payment, pid)
    if not p or p.user_id != u.id:
        raise HTTPException(404)
    # the page is waiting: ask Platega directly, so crediting does not depend on the callback
    if p.provider == "platega" and p.external_id and not p.is_paid and p.status == "PENDING" and not kv.get(f"paychk:{p.id}"):
        kv.put(f"paychk:{p.id}", 1, 5)
        try:
            st = str((await platega.get(p.external_id) or {}).get("status", "")).upper()
        except Exception as e:
            log.warning("platega status for payment %s: %s", p.id, e)
            st = ""
        if st == "CONFIRMED":
            await billing.credit_payment(s, p.id)
        p = await s.get(Payment, pid, populate_existing=True)
    return {"id": p.id, "status": p.status, "is_paid": p.is_paid, "amount_kopeks": p.amount_kopeks}


@r.get("/transactions")
async def transactions(page: int = 1, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(Transaction).where(Transaction.user_id == u.id)
                            .order_by(Transaction.created_at.desc()).offset((page - 1) * 30).limit(30))).all()
    return [{"id": t.id, "type": t.type, "amount_kopeks": t.amount_kopeks, "description": t.description,
             "created_at": t.created_at} for t in rows]


async def relay_to_legacy(raw: bytes, request: Request) -> Response:
    """Not our payment: hand it to Bedolaga unchanged and return its answer, so Platega retries if Bedolaga is down."""
    h = {k: v for k, v in request.headers.items() if k in ("content-type", "x-merchantid", "x-secret")}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            a = await c.post(settings.LEGACY_WEBHOOK_URL, content=raw, headers=h)
    except httpx.HTTPError as e:
        log.error("legacy webhook relay failed: %s", e)
        raise HTTPException(502, "relay failed")
    log.info("platega webhook relayed to Bedolaga: %s", a.status_code)
    return Response(a.content, a.status_code, media_type=a.headers.get("content-type"))


@r.post("/webhooks/platega")
async def platega_webhook(request: Request):
    raw = await request.body()
    if not raw.strip() and not request.headers.get("x-secret"):
        return {"status": "ok"}  # provider verification ping
    if not platega.webhook_authentic(request.headers):
        raise HTTPException(401)
    data = json.loads(raw)
    ext = str(data.get("id") or data.get("transactionId") or "")
    status = str(data.get("status", "")).upper()
    async with Session() as s:
        p = await s.scalar(select(Payment).where(Payment.provider == "platega", Payment.external_id == ext))
        if not p:
            if settings.LEGACY_WEBHOOK_URL:
                return await relay_to_legacy(raw, request)
            log.warning("platega webhook for unknown transaction %s", ext)
            return {"status": "ignored"}
        log.info("platega webhook: payment %s, status %s", p.id, status)
        if status == "CONFIRMED":
            # double-check with the API before crediting money
            info = await platega.get(ext)
            if info and str(info.get("status", "")).upper() == "CONFIRMED":
                await billing.credit_payment(s, p.id, data)
        elif status in ("CANCELED", "CHARGEBACKED") and not p.is_paid:
            p.status = status
            p.callback_payload = data
            await s.commit()
    return {"status": "ok"}


# ---------- devices ----------
@r.get("/subscription/devices")
async def devices(u: User = Depends(current_user)):
    if not u.panel_id:
        return {"devices": [], "limit": 0}
    return {"devices": [{"hwid": d["hwid"], "platform": d.get("platform"), "model": d.get("deviceModel"),
                         "os": d.get("osVersion"), "app": (d.get("userAgent") or "").split("/")[0],
                         "last_seen": d.get("updatedAt")} for d in await panel.devices(u.panel_id)]}


@r.delete("/subscription/devices/{hwid}")
async def device_delete(hwid: str, u: User = Depends(current_user)):
    if not u.panel_id:
        raise HTTPException(404)
    if settings.TEST_MODE and not u.allow_remnawave_writes:
        raise HTTPException(423, "TEST_MODE: panel writes disabled for this user")
    await panel.delete_device(u.panel_id, hwid)
    return {"ok": True}


# ---------- instructions (admin-editable JSON in settings) ----------
@r.get("/instructions")
async def instructions(s: AsyncSession = Depends(get_session)):
    row = await s.get(Setting, "instructions")
    return row.value if row else []


# ---------- support ----------
class NewTicket(BaseModel):
    title: str = Field(max_length=200)
    text: str = Field(min_length=1, max_length=4000)


class NewMsg(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


async def forward_to_admins(s: AsyncSession, u: User, t: Ticket, m: TicketMessage, first: bool):
    head = "🆘 Новое обращение" if first else "💬 Сообщение в обращении"
    txt = (f"{head} <b>#{t.id}</b> «{notify.esc(t.title)}»\nот {notify.who(u)}\n\n{notify.esc(m.text)}\n\n"
           f"<i>Ответьте на это сообщение (reply), чтобы ответить пользователю.</i>")
    sent = await notify.to_admins(txt)
    if sent:
        m.admin_chat_id, m.admin_message_id = sent[0]
        for chat, mid in sent:
            from .. import kv
            kv.put(f"adm:{chat}:{mid}", t.id, 60 * 86400)
    await s.commit()


@r.get("/support/tickets")
async def my_tickets(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(Ticket).where(Ticket.user_id == u.id).order_by(Ticket.updated_at.desc()))).all()
    return [{"id": t.id, "title": t.title, "status": t.status, "updated_at": t.updated_at} for t in rows]


@r.post("/support/tickets")
async def new_ticket(body: NewTicket, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    t = Ticket(user_id=u.id, title=body.title.strip() or "Обращение")
    s.add(t)
    await s.flush()
    m = TicketMessage(ticket_id=t.id, text=body.text)
    s.add(m)
    await s.flush()
    await forward_to_admins(s, u, t, m, first=True)
    return {"id": t.id}


@r.get("/support/tickets/{tid}")
async def ticket(tid: int, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    t = await s.get(Ticket, tid)
    if not t or t.user_id != u.id:
        raise HTTPException(404)
    msgs = (await s.scalars(select(TicketMessage).where(TicketMessage.ticket_id == t.id).order_by(TicketMessage.id))).all()
    return {"id": t.id, "title": t.title, "status": t.status,
            "messages": [{"id": m.id, "from_admin": m.is_from_admin, "text": m.text, "created_at": m.created_at} for m in msgs]}


@r.post("/support/tickets/{tid}/messages")
async def ticket_msg(tid: int, body: NewMsg, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    t = await s.get(Ticket, tid)
    if not t or t.user_id != u.id:
        raise HTTPException(404)
    t.status = "open"
    t.closed_at = None
    m = TicketMessage(ticket_id=t.id, text=body.text)
    s.add(m)
    await s.flush()
    await forward_to_admins(s, u, t, m, first=False)
    return {"ok": True}
