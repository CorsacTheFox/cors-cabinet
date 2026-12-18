"""Old cabinet API (/api/cabinet/...) for installed Android and desktop apps: sign-in, subscription, balance, devices.
Purchases are not here: the apps then offer to buy in the bot. Remove when the apps have moved to the new API."""
from datetime import timezone

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import billing, notify
from ..config import settings
from ..db import get_session
from ..models import Subscription, Tariff, Transaction, User
from ..security import current_user
from . import auth, user

r = APIRouter(prefix="/api/cabinet", tags=["old apps"])


@r.post("/auth/deeplink/request")
async def deeplink_request():
    d = await auth.deeplink_start()
    me = await notify.bot.me() if notify.bot else None
    return {"token": d["token"], "bot_username": me.username if me else "", "expires_in": d["expires_in"]}


@r.post("/auth/deeplink/poll")
async def deeplink_poll(body: dict, response: Response, s: AsyncSession = Depends(get_session)):
    d = await auth.deeplink_poll(body, s)
    if d["status"] == "pending":
        response.status_code = 202
    return d


r.add_api_route("/auth/email/login", auth.email_login, methods=["POST"])
r.add_api_route("/auth/refresh", auth.refresh, methods=["POST"])
r.add_api_route("/auth/logout", auth.logout, methods=["POST"])
r.add_api_route("/auth/oauth/google/callback", auth.google_callback, methods=["POST"])
r.add_api_route("/subscription/devices/{hwid}", user.device_delete, methods=["DELETE"])


@r.get("/auth/oauth/providers")
async def providers():
    return {"providers": [{"name": "google", "display_name": "Google"}] if settings.OAUTH_GOOGLE_CLIENT_ID else []}


@r.get("/auth/oauth/google/authorize")
async def authorize():
    return {"authorize_url": (await auth.google_url())["url"]}


@r.get("/auth/me")
async def me(u: User = Depends(current_user)):
    return {"id": u.id, "telegram_id": u.telegram_id, "username": u.username or "", "first_name": u.first_name or "",
            "email": u.email or "", "balance_kopeks": u.balance_kopeks}


@r.get("/subscription")
async def subscription(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    sub = await s.scalar(select(Subscription).where(Subscription.user_id == u.id))
    if not sub:
        return {"has_subscription": False, "subscription": None}
    tariff = await s.get(Tariff, sub.tariff_id) if sub.tariff_id else None
    left = sub.end_date - billing.now()
    active = sub.status == "active" and left.total_seconds() > 0
    used = sub.traffic_used_bytes / 1024 ** 3
    return {"has_subscription": True, "subscription": {
        "id": sub.id, "status": "active" if active else "expired", "is_active": active, "is_trial": sub.is_trial,
        "end_date": sub.end_date.astimezone(timezone.utc).isoformat(), "days_left": max(0, left.days),
        "traffic_limit_gb": sub.traffic_limit_gb, "traffic_used_gb": round(used, 2),
        "traffic_used_percent": min(100, round(used / sub.traffic_limit_gb * 100, 1)) if sub.traffic_limit_gb else 0,
        "device_limit": sub.device_limit, "tariff_id": sub.tariff_id, "tariff_name": tariff.name if tariff else None,
        "subscription_url": sub.subscription_url or ""}}


@r.get("/balance")
async def balance(u: User = Depends(current_user)):
    return {"balance_kopeks": u.balance_kopeks, "balance_rubles": u.balance_kopeks / 100}


@r.get("/balance/transactions")
async def deposits(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(Transaction).where(Transaction.user_id == u.id, Transaction.type == "deposit")
                            .order_by(Transaction.created_at.desc()).limit(20))).all()
    return {"items": [{"id": t.id, "type": t.type, "amount_kopeks": t.amount_kopeks, "description": t.description,
                       "created_at": t.created_at} for t in rows], "total": len(rows)}


@r.get("/balance/payment-methods")
@r.get("/subscription/renewal-options")
async def empty():
    return []


@r.get("/subscription/purchase-options")
async def no_options():
    return {"tariffs": []}


@r.get("/subscription/devices")
async def devices(u: User = Depends(current_user), s: AsyncSession = Depends(get_session)):
    d = (await user.devices(u))["devices"]
    limit = await s.scalar(select(Subscription.device_limit).where(Subscription.user_id == u.id))
    return {"devices": [{"hwid": x["hwid"], "platform": x["platform"] or "", "device_model": x["model"] or "",
                         "created_at": x["last_seen"], "local_name": None} for x in d], "total": len(d), "device_limit": limit or 0}
