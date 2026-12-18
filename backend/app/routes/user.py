import json
import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import billing, notify, platega
from ..config import settings
from ..db import Session, get_session
from ..models import Payment, Setting, Subscription, Tariff, Ticket, TicketMessage, Transaction, User
from ..remnawave import panel
from ..security import current_user, is_admin

log = logging.getLogger("user")
r = APIRouter(prefix="/api", tags=["user"])

MIN_TOPUP = 10000      # 100 ₽ (Platega minimum)
MAX_TOPUP = 10000000   # 100 000 ₽


def sub_out(sub: Subscription | None, tariff_name: str | None = None) -> dict | None:
    if not sub:
        return None
    return {"id": sub.id, "status": "active" if sub.end_date > billing.now() and sub.status == "active" else "expired",
            "tariff_id": sub.tariff_id, "tariff_name": tariff_name, "is_trial": sub.is_trial,
            "start_date": sub.start_date, "end_date": sub.end_date, "traffic_limit_gb": sub.traffic_limit_gb,
            "traffic_used_bytes": sub.traffic_used_bytes, "device_limit": sub.device_limit,
            "subscription_url": sub.subscription_url}


@r.get("/me")
async def me(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == u.id))
    tname = (await s.get(Tariff, sub.tariff_id)).name if sub and sub.tariff_id else None
    return {"id": u.id, "telegram_id": u.telegram_id, "username": u.username, "first_name": u.first_name,
            "email": u.email, "email_verified": u.email_verified, "has_password": bool(u.password_hash),
            "google_linked": bool(u.google_id), "balance_kopeks": u.balance_kopeks,
            "notify_reminders": u.notify_reminders, "trial_available": not u.trial_used and sub is None,
            "is_admin": is_admin(u), "subscription": sub_out(sub, tname)}


@r.patch("/me")
async def me_update(body: dict, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    if "notify_reminders" in body:
        u = await s.get(User, u.id)
        u.notify_reminders = bool(body["notify_reminders"])
        await s.commit()
    return {"ok": True}


@r.get("/tariffs")
async def tariffs(s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(Tariff).where(Tariff.is_active).order_by(Tariff.sort, Tariff.id))).all()
    return [{"id": t.id, "name": t.name, "description": t.description, "traffic_gb": t.traffic_gb,
             "device_limit": t.device_limit, "trial_available": t.trial_available, "trial_days": t.trial_days,
             "periods": sorted([{"days": int(d), "price_kopeks": p} for d, p in (t.prices or {}).items()],
                               key=lambda x: x["days"])} for t in rows]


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
async def topup(body: TopUp, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    return await create_payment(s, u, body.amount_kopeks, None)


class Buy(BaseModel):
    tariff_id: int
    days: int


@r.post("/subscription/buy")
async def buy(body: Buy, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    t = await s.get(Tariff, body.tariff_id)
    if not t or not t.is_active or str(body.days) not in (t.prices or {}):
        raise HTTPException(400, "tariff/period not available")
    price = t.prices[str(body.days)]
    fresh = await s.get(User, u.id)
    if fresh.balance_kopeks >= price:
        sub = await billing.buy_from_balance(s, u.id, t.id, body.days)
        return {"status": "paid", "subscription": sub_out(sub, t.name)}
    # not enough: pay the difference, purchase runs automatically after confirmation
    pay = await create_payment(s, fresh, price - fresh.balance_kopeks, {"buy": {"tariff_id": t.id, "days": body.days}})
    return {"status": "payment_required", **pay}


@r.post("/subscription/trial")
async def trial(body: dict, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    sub = await billing.start_trial(s, u.id, int(body.get("tariff_id", 0)))
    return {"subscription": sub_out(sub)}


@r.get("/payments/{pid}")
async def payment_status(pid: int, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    p = await s.get(Payment, pid)
    if not p or p.user_id != u.id:
        raise HTTPException(404)
    return {"id": p.id, "status": p.status, "is_paid": p.is_paid, "amount_kopeks": p.amount_kopeks}


@r.get("/transactions")
async def transactions(page: int = 1, u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(Transaction).where(Transaction.user_id == u.id)
                            .order_by(Transaction.created_at.desc()).offset((page - 1) * 30).limit(30))).all()
    return [{"id": t.id, "type": t.type, "amount_kopeks": t.amount_kopeks, "description": t.description,
             "created_at": t.created_at} for t in rows]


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
            log.warning("platega webhook for unknown transaction %s", ext)
            return {"status": "ignored"}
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
