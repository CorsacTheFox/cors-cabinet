import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .db import get_session
from .models import RefreshToken, User

ACCESS_TTL = timedelta(minutes=30)
REFRESH_TTL = timedelta(days=60)


def now() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt(12)).decode()


def check_password(p: str, h: str | None) -> bool:
    if not h:
        return False
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except ValueError:
        return False


def sign(payload: dict, ttl: timedelta) -> str:
    return jwt.encode({**payload, "exp": now() + ttl}, settings.JWT_SECRET, algorithm="HS256")


def unsign(token: str) -> dict:
    try:
        return jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "invalid token")


async def issue_tokens(s: AsyncSession, user: User) -> dict:
    raw = secrets.token_urlsafe(48)
    s.add(RefreshToken(user_id=user.id, token_hash=hashlib.sha256(raw.encode()).hexdigest(), expires_at=now() + REFRESH_TTL))
    user.last_activity = now()
    await s.commit()
    return {"access_token": sign({"sub": str(user.id), "t": "a"}, ACCESS_TTL), "refresh_token": raw,
            "expires_in": int(ACCESS_TTL.total_seconds())}


async def rotate_refresh(s: AsyncSession, raw: str) -> dict:
    h = hashlib.sha256(raw.encode()).hexdigest()
    rt = await s.scalar(select(RefreshToken).where(RefreshToken.token_hash == h))
    if not rt or rt.revoked or rt.expires_at < now():
        raise HTTPException(401, "refresh expired")
    rt.revoked = True
    user = await s.get(User, rt.user_id)
    if not user or user.status != "active":
        raise HTTPException(403, "user blocked")
    return await issue_tokens(s, user)


async def revoke_refresh(s: AsyncSession, raw: str):
    h = hashlib.sha256(raw.encode()).hexdigest()
    rt = await s.scalar(select(RefreshToken).where(RefreshToken.token_hash == h))
    if rt:
        rt.revoked = True
        await s.commit()


async def current_user(request: Request, s: AsyncSession = Depends(get_session)) -> User:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise HTTPException(401, "no token")
    data = unsign(auth[7:])
    if data.get("t") != "a":
        raise HTTPException(401, "wrong token type")
    user = await s.get(User, int(data["sub"]))
    if not user or user.status != "active":
        raise HTTPException(401, "user not found")
    return user


def is_admin(user: User) -> bool:
    return bool(user.telegram_id and user.telegram_id in settings.admin_ids)


async def admin_user(user: User = Depends(current_user)) -> User:
    if not is_admin(user):
        raise HTTPException(403, "admins only")
    return user


# ---------------- Telegram ----------------

def verify_webapp_init_data(init_data: str, max_age: int = 86400) -> dict:
    """Telegram Mini App initData check (HMAC with key derived from 'WebAppData')."""
    pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    got = pairs.pop("hash", "")
    dcs = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
    secret = hmac.new(b"WebAppData", settings.BOT_TOKEN.encode(), hashlib.sha256).digest()
    if not hmac.compare_digest(hmac.new(secret, dcs.encode(), hashlib.sha256).hexdigest(), got):
        raise HTTPException(401, "bad initData")
    if time.time() - int(pairs.get("auth_date", 0)) > max_age:
        raise HTTPException(401, "initData expired")
    return json.loads(pairs.get("user", "{}"))


def verify_login_widget(data: dict, max_age: int = 86400) -> dict:
    """Telegram Login Widget check (key = sha256(bot_token))."""
    data = {k: str(v) for k, v in data.items() if v is not None}
    got = data.pop("hash", "")
    dcs = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    secret = hashlib.sha256(settings.BOT_TOKEN.encode()).digest()
    if not hmac.compare_digest(hmac.new(secret, dcs.encode(), hashlib.sha256).hexdigest(), got):
        raise HTTPException(401, "bad login data")
    if time.time() - int(data.get("auth_date", 0)) > max_age:
        raise HTTPException(401, "login data expired")
    return data
