import re
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import kv, mailer, notify, referral
from ..config import settings
from ..db import get_session
from ..models import User
from ..security import (check_password, hash_password, issue_tokens, revoke_refresh, rotate_refresh, sign,
                        unsign, verify_login_widget, verify_webapp_init_data)

r = APIRouter(prefix="/api/auth", tags=["auth"])
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class Tokens(BaseModel):
    refresh_token: str


async def user_by_telegram(s: AsyncSession, tg: dict, ref: str | None = None) -> User:
    tid = int(tg["id"])
    u = await s.scalar(select(User).where(User.telegram_id == tid))
    if not u:
        u = User(telegram_id=tid)
        s.add(u)
        await s.flush()
        await referral.attach(s, u, ref)
        await notify.to_admins(f"👤 Новый пользователь: {notify.who(u)} (Telegram)")
    u.username = tg.get("username") or u.username
    u.first_name = tg.get("first_name") or u.first_name
    u.last_name = tg.get("last_name") or u.last_name
    if u.status != "active":
        raise HTTPException(403, "user blocked")
    return u


@r.get("/config")
async def auth_config():
    me = await notify.bot.me() if notify.bot else None
    return {"bot_username": me.username if me else None, "google": bool(settings.OAUTH_GOOGLE_CLIENT_ID)}


# ---------- Telegram ----------
class InitData(BaseModel):
    init_data: str
    ref: str | None = None


@r.post("/telegram/webapp")
async def tg_webapp(body: InitData, s: AsyncSession = Depends(get_session)):
    u = await user_by_telegram(s, verify_webapp_init_data(body.init_data), body.ref)
    return await issue_tokens(s, u)


@r.post("/telegram/widget")
async def tg_widget(body: dict, s: AsyncSession = Depends(get_session)):
    u = await user_by_telegram(s, verify_login_widget(body))
    return await issue_tokens(s, u)


# deep link: app/web shows t.me/<bot>?start=login_<token>; bot confirms; client polls
@r.post("/deeplink/start")
async def deeplink_start(body: dict | None = None):
    token = secrets.token_urlsafe(16)
    kv.put(f"dl:{token}", {"user_id": None, "ref": str((body or {}).get("ref") or "")[:64]}, 600)
    me = await notify.bot.me() if notify.bot else None
    return {"token": token, "url": f"https://t.me/{me.username if me else ''}?start=login_{token}", "expires_in": 600}


@r.post("/deeplink/poll")
async def deeplink_poll(body: dict, s: AsyncSession = Depends(get_session)):
    st = kv.get(f"dl:{body.get('token', '')}")
    if st is None:
        raise HTTPException(410, "expired")
    if not st["user_id"]:
        return {"status": "pending"}
    kv.get(f"dl:{body['token']}", pop=True)
    u = await s.get(User, st["user_id"])
    return {"status": "ok", **(await issue_tokens(s, u))}


# ---------- Email ----------
class EmailPass(BaseModel):
    email: str
    password: str


class EmailCode(BaseModel):
    email: str
    code: str
    password: str | None = None
    ref: str | None = None


def _norm(e: str) -> str:
    e = e.strip().lower()
    if not EMAIL_RE.match(e):
        raise HTTPException(400, "invalid email")
    return e


async def _send_code(email: str, purpose: str, extra: dict | None = None):
    if kv.get(f"mailrl:{email}"):
        raise HTTPException(429, "wait a minute before requesting another code")
    code = f"{secrets.randbelow(10 ** 6):06d}"
    kv.put(f"code:{purpose}:{email}", {"code": code, "tries": 0, **(extra or {})}, 900)
    kv.put(f"mailrl:{email}", 1, 60)
    subj = "Код подтверждения" if purpose == "verify" else "Сброс пароля"
    await mailer.send(email, f"Cors.Connect — {subj}", f"Ваш код: {code}\n\nКод действует 15 минут. "
                                                       f"Если вы ничего не запрашивали, просто проигнорируйте письмо.")


def _take_code(email: str, purpose: str, code: str) -> dict:
    st = kv.get(f"code:{purpose}:{email}")
    if not st:
        raise HTTPException(400, "code expired")
    st["tries"] += 1
    if st["tries"] > 5:
        kv.get(f"code:{purpose}:{email}", pop=True)
        raise HTTPException(429, "too many attempts")
    if not secrets.compare_digest(st["code"], code.strip()):
        raise HTTPException(400, "wrong code")
    kv.get(f"code:{purpose}:{email}", pop=True)
    return st


@r.post("/email/register")
async def email_register(body: EmailPass, s: AsyncSession = Depends(get_session)):
    email = _norm(body.email)
    if len(body.password) < 8:
        raise HTTPException(400, "password too short")
    if await s.scalar(select(User.id).where(func.lower(User.email) == email, User.password_hash.is_not(None))):
        raise HTTPException(409, "email already registered")
    await _send_code(email, "verify", {"ph": hash_password(body.password)})
    return {"status": "code_sent"}


@r.post("/email/verify")
async def email_verify(body: EmailCode, s: AsyncSession = Depends(get_session)):
    email = _norm(body.email)
    st = _take_code(email, "verify", body.code)
    u = await s.scalar(select(User).where(func.lower(User.email) == email))
    if not u:
        u = User(email=email)
        s.add(u)
        await s.flush()
        await referral.attach(s, u, body.ref)
        await notify.to_admins(f"👤 Новый пользователь: {notify.who(u)} (почта)")
    u.password_hash, u.email_verified = st["ph"], True
    return await issue_tokens(s, u)


@r.post("/email/login")
async def email_login(body: EmailPass, s: AsyncSession = Depends(get_session)):
    email = _norm(body.email)
    u = await s.scalar(select(User).where(func.lower(User.email) == email))
    if not u or not check_password(body.password, u.password_hash):
        raise HTTPException(401, "wrong email or password")
    if u.status != "active":
        raise HTTPException(403, "user blocked")
    return await issue_tokens(s, u)


@r.post("/password/forgot")
async def password_forgot(body: dict, s: AsyncSession = Depends(get_session)):
    email = _norm(body.get("email", ""))
    if await s.scalar(select(User.id).where(func.lower(User.email) == email)):
        await _send_code(email, "reset")
    return {"status": "code_sent"}  # same answer either way


@r.post("/password/reset")
async def password_reset(body: EmailCode, s: AsyncSession = Depends(get_session)):
    email = _norm(body.email)
    if not body.password or len(body.password) < 8:
        raise HTTPException(400, "password too short")
    _take_code(email, "reset", body.code)
    u = await s.scalar(select(User).where(func.lower(User.email) == email))
    if not u:
        raise HTTPException(404, "user not found")
    u.password_hash, u.email_verified = hash_password(body.password), True
    return await issue_tokens(s, u)


# ---------- Google ----------
def google_redirect() -> str:
    return settings.PUBLIC_URL.rstrip("/") + "/auth/oauth/callback"


@r.get("/google/url")
async def google_url():
    if not settings.OAUTH_GOOGLE_CLIENT_ID:
        raise HTTPException(404, "google disabled")
    state = sign({"p": "google", "n": secrets.token_hex(8)}, __import__("datetime").timedelta(minutes=10))
    q = {"client_id": settings.OAUTH_GOOGLE_CLIENT_ID, "redirect_uri": google_redirect(), "response_type": "code",
         "scope": "openid email profile", "state": state, "prompt": "select_account"}
    return {"url": "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(q)}


class OAuthCb(BaseModel):
    code: str
    state: str
    ref: str | None = None


@r.post("/google/callback")
async def google_callback(body: OAuthCb, s: AsyncSession = Depends(get_session)):
    if unsign(body.state).get("p") != "google":
        raise HTTPException(400, "bad state")
    async with httpx.AsyncClient(timeout=20) as c:
        t = await c.post("https://oauth2.googleapis.com/token", data={
            "code": body.code, "client_id": settings.OAUTH_GOOGLE_CLIENT_ID,
            "client_secret": settings.OAUTH_GOOGLE_CLIENT_SECRET, "redirect_uri": google_redirect(),
            "grant_type": "authorization_code"})
        if t.status_code != 200:
            raise HTTPException(400, "google exchange failed")
        info = (await c.get("https://openidconnect.googleapis.com/v1/userinfo",
                            headers={"Authorization": f"Bearer {t.json()['access_token']}"})).json()
    gid, email = info.get("sub"), (info.get("email") or "").lower() or None
    if not gid:
        raise HTTPException(400, "no google id")
    u = await s.scalar(select(User).where(User.google_id == gid))
    if not u and email and info.get("email_verified"):
        u = await s.scalar(select(User).where(func.lower(User.email) == email))  # link to existing email account
    if not u:
        u = User(email=email, email_verified=bool(info.get("email_verified")), first_name=info.get("given_name"))
        s.add(u)
        await s.flush()
        await referral.attach(s, u, body.ref)
        await notify.to_admins(f"👤 Новый пользователь: {notify.who(u)} (Google)")
    u.google_id = gid
    if u.status != "active":
        raise HTTPException(403, "user blocked")
    return await issue_tokens(s, u)


# ---------- tokens ----------
@r.post("/refresh")
async def refresh(body: Tokens, s: AsyncSession = Depends(get_session)):
    return await rotate_refresh(s, body.refresh_token)


@r.post("/logout")
async def logout(body: Tokens, s: AsyncSession = Depends(get_session)):
    await revoke_refresh(s, body.refresh_token)
    return {"ok": True}
