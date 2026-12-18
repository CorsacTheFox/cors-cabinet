"""Referral programme. Same rules as in Bedolaga: the inviter gets a percent of every topup; on the first topup
of at least min_topup both sides also get a fixed bonus."""
import secrets

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import ReferralEarning, Setting, Transaction, User

DEFAULTS = {"enabled": True, "percent": 25, "min_topup_kopeks": 10000, "friend_bonus_kopeks": 10000,
            "inviter_bonus_kopeks": 10000}


async def rules(s: AsyncSession) -> dict:
    row = await s.get(Setting, "referral")
    return {**DEFAULTS, **((row.value if row else None) or {})}


async def code_of(s: AsyncSession, uid: int) -> str:
    u = await s.scalar(select(User).where(User.id == uid).with_for_update())
    if not u.referral_code:
        u.referral_code = "ref" + secrets.token_hex(5)
    await s.commit()
    return u.referral_code


async def attach(s: AsyncSession, new_user: User, code: str | None):
    """Only for accounts created right now, so nobody can pick an inviter later."""
    if not code or not (await rules(s))["enabled"]:
        return
    inviter = await s.scalar(select(User).where(User.referral_code == code[:64], User.status == "active"))
    if inviter and inviter.id != new_user.id:
        new_user.referred_by_id = inviter.id


async def reward(s: AsyncSession, user: User, amount: int, when) -> list[tuple[User, int, str]]:
    """Runs inside the topup transaction, so money and bonuses are saved together. Returns what to announce."""
    r = await rules(s)
    if not user.referred_by_id or not r["enabled"]:
        return []
    inviter = await s.scalar(select(User).where(User.id == user.referred_by_id).with_for_update()
                             .execution_options(populate_existing=True))
    if not inviter:
        return []

    def pay(to: User, k: int, text: str):
        to.balance_kopeks += k
        s.add(Transaction(user_id=to.id, type="referral_reward", amount_kopeks=k, description=text, completed_at=when))

    out = []
    percent = inviter.referral_percent if inviter.referral_percent is not None else r["percent"]
    total, reason, text = amount * percent // 100, "referral_commission_topup", f"Комиссия {percent}% с пополнения друга"
    if not user.first_topup_done and amount >= r["min_topup_kopeks"]:
        user.first_topup_done = True
        total += r["inviter_bonus_kopeks"]
        reason, text = "referral_first_topup", "Бонус за первое пополнение друга"
        if r["friend_bonus_kopeks"] > 0:
            pay(user, r["friend_bonus_kopeks"], "Бонус за первое пополнение по приглашению")
            out.append((user, r["friend_bonus_kopeks"], "за первое пополнение по приглашению"))
    if total > 0:
        pay(inviter, total, text)
        s.add(ReferralEarning(user_id=inviter.id, referral_id=user.id, amount_kopeks=total, reason=reason))
        out.append((inviter, total, "за пополнение приглашённого друга"))
    return out
