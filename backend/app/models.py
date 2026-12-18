from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, false, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def ts(**kw):
    return mapped_column(DateTime(timezone=True), **kw)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    telegram_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    username: Mapped[str | None] = mapped_column(String(64))
    first_name: Mapped[str | None] = mapped_column(String(128))
    last_name: Mapped[str | None] = mapped_column(String(128))
    language: Mapped[str] = mapped_column(String(8), default="ru")
    status: Mapped[str] = mapped_column(String(16), default="active")  # active / blocked / deleted
    email: Mapped[str | None] = mapped_column(String(255), unique=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    google_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    remnawave_uuid: Mapped[str | None] = mapped_column(String(64), unique=True)
    panel_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)  # Remnawave numeric user id
    trial_used: Mapped[bool] = mapped_column(Boolean, default=False)
    balance_kopeks: Mapped[int] = mapped_column(BigInteger, default=0)
    referred_by_id: Mapped[int | None] = mapped_column(Integer)
    referral_code: Mapped[str | None] = mapped_column(String(64), unique=True)
    referral_percent: Mapped[int | None] = mapped_column(Integer)  # personal commission, None = common setting
    first_topup_done: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # first-topup referral bonus is settled
    promo_group_id: Mapped[int | None] = mapped_column(Integer)  # None = default group
    notify_reminders: Mapped[bool] = mapped_column(Boolean, default=True)
    bot_blocked: Mapped[bool] = mapped_column(Boolean, default=False)
    allow_remnawave_writes: Mapped[bool] = mapped_column(Boolean, default=False)  # TEST_MODE guard
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    last_activity: Mapped[datetime | None] = ts()


class Tariff(Base):
    __tablename__ = "tariffs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str | None] = mapped_column(Text)
    prices: Mapped[dict] = mapped_column(JSONB, default=dict)  # {"30": 25900, "90": 64900} days -> kopeks
    traffic_gb: Mapped[int] = mapped_column(Integer, default=0)  # 0 = unlimited
    device_limit: Mapped[int] = mapped_column(Integer, default=5)
    squads: Mapped[list] = mapped_column(JSONB, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    trial_available: Mapped[bool] = mapped_column(Boolean, default=False)
    trial_days: Mapped[int] = mapped_column(Integer, default=3)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)


class PromoGroup(Base):
    """Discount group: percent off the tariff price by period, {"30": 25}."""
    __tablename__ = "promo_groups"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(128), unique=True)
    discounts: Mapped[dict] = mapped_column(JSONB, default=dict)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)


class ReferralEarning(Base):
    __tablename__ = "referral_earnings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)  # who invited
    referral_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    amount_kopeks: Mapped[int] = mapped_column(BigInteger)
    reason: Mapped[str] = mapped_column(String(32))  # referral_first_topup / referral_commission_topup
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())


class Subscription(Base):
    __tablename__ = "subscriptions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    tariff_id: Mapped[int | None] = mapped_column(ForeignKey("tariffs.id"))
    status: Mapped[str] = mapped_column(String(16), default="active")  # active / expired / disabled
    is_trial: Mapped[bool] = mapped_column(Boolean, default=False)
    start_date: Mapped[datetime] = ts()
    end_date: Mapped[datetime] = ts()
    traffic_limit_gb: Mapped[int] = mapped_column(Integer, default=0)
    traffic_used_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    device_limit: Mapped[int] = mapped_column(Integer, default=5)
    autopay: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # renew from balance 3 days before the end
    autopay_days: Mapped[int | None] = mapped_column(Integer)  # chosen period, None = shortest one of the tariff
    squads: Mapped[list] = mapped_column(JSONB, default=list)
    subscription_url: Mapped[str | None] = mapped_column(String(512))
    remnawave_short_uuid: Mapped[str | None] = mapped_column(String(64))
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    updated_at: Mapped[datetime] = ts(server_default=func.now(), onupdate=func.now())


class Transaction(Base):
    """Balance ledger: deposit (+), subscription_payment (-), referral_reward (+), gift_payment (-), withdrawal, manual."""
    __tablename__ = "transactions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(32))
    amount_kopeks: Mapped[int] = mapped_column(BigInteger)
    description: Mapped[str | None] = mapped_column(Text)
    payment_method: Mapped[str | None] = mapped_column(String(64))
    external_id: Mapped[str | None] = mapped_column(Text)
    is_completed: Mapped[bool] = mapped_column(Boolean, default=True)
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    completed_at: Mapped[datetime | None] = ts()


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (UniqueConstraint("provider", "external_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    provider: Mapped[str] = mapped_column(String(16), default="platega")
    external_id: Mapped[str | None] = mapped_column(String(128))
    amount_kopeks: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16), default="PENDING")  # PENDING / CONFIRMED / CANCELED
    is_paid: Mapped[bool] = mapped_column(Boolean, default=False)
    redirect_url: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict | None] = mapped_column(JSONB)  # what to do after payment (e.g. buy tariff)
    callback_payload: Mapped[dict | None] = mapped_column(JSONB)
    transaction_id: Mapped[int | None] = mapped_column(ForeignKey("transactions.id"))
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    paid_at: Mapped[datetime | None] = ts()


class Ticket(Base):
    __tablename__ = "tickets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), default="open")  # open / answered / closed
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    updated_at: Mapped[datetime] = ts(server_default=func.now(), onupdate=func.now())
    closed_at: Mapped[datetime | None] = ts()


class TicketMessage(Base):
    __tablename__ = "ticket_messages"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    is_from_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    text: Mapped[str] = mapped_column(Text)
    media_file_id: Mapped[str | None] = mapped_column(String(255))
    media_type: Mapped[str | None] = mapped_column(String(16))
    admin_chat_id: Mapped[int | None] = mapped_column(BigInteger)       # where the admin copy was sent
    admin_message_id: Mapped[int | None] = mapped_column(BigInteger)    # reply-to mapping
    legacy_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = ts(server_default=func.now())


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = ts()
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = ts(server_default=func.now())


class LegalConsent(Base):
    __tablename__ = "legal_consents"
    __table_args__ = (UniqueConstraint("user_id", "document"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    document: Mapped[str] = mapped_column(String(32))  # terms / privacy; public_offer / privacy_policy = imported from Bedolaga
    source: Mapped[str] = mapped_column(String(32), default="cabinet")
    accepted_at: Mapped[datetime] = ts(server_default=func.now())


class NotificationLog(Base):
    """Idempotency for automatic notifications: one row per (user, kind, key)."""
    __tablename__ = "notification_log"
    __table_args__ = (UniqueConstraint("user_id", "kind", "key"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(32))
    key: Mapped[str] = mapped_column(String(64))  # e.g. end_date iso for expiry reminders
    sent_at: Mapped[datetime] = ts(server_default=func.now())


class Broadcast(Base):
    __tablename__ = "broadcasts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    text: Mapped[str] = mapped_column(Text)
    photo_file_id: Mapped[str | None] = mapped_column(String(255))
    button_text: Mapped[str | None] = mapped_column(String(64))
    button_url: Mapped[str | None] = mapped_column(String(512))
    segment: Mapped[str] = mapped_column(String(16), default="all")  # all / active / expired / no_sub
    status: Mapped[str] = mapped_column(String(16), default="draft")  # draft / sending / done
    sent: Mapped[int] = mapped_column(Integer, default=0)
    failed: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = ts(server_default=func.now())
    finished_at: Mapped[datetime | None] = ts()


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict | list | str | int | None] = mapped_column(JSONB)
