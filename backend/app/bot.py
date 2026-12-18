"""Telegram bot: /start (+login deep links), support chat in both directions."""
import logging

from aiogram import Dispatcher, F
from aiogram.filters import CommandObject, CommandStart
from aiogram.types import Message
from sqlalchemy import and_, select

from . import kv, notify
from .db import Session
from .models import Ticket, TicketMessage, User
from .config import settings

log = logging.getLogger("bot")
dp = Dispatcher()


async def ensure_user(s, m: Message) -> User:
    u = await s.scalar(select(User).where(User.telegram_id == m.from_user.id))
    if not u:
        u = User(telegram_id=m.from_user.id)
        s.add(u)
        await s.flush()
        await notify.to_admins(f"👤 Новый пользователь: @{notify.esc(m.from_user.username or '-')} tg:{m.from_user.id}")
    u.username = m.from_user.username
    u.first_name = m.from_user.first_name
    u.last_name = m.from_user.last_name
    u.bot_blocked = False
    await s.commit()
    return u


@dp.message(CommandStart())
async def start(m: Message, command: CommandObject):
    async with Session() as s:
        u = await ensure_user(s, m)
    arg = command.args or ""
    if arg.startswith("login_"):
        key = f"dl:{arg[6:]}"
        st = kv.get(key)
        if st is None:
            await m.answer("Ссылка для входа устарела. Запросите вход заново в приложении.")
            return
        kv.put(key, {"user_id": u.id}, 300)
        await m.answer("✅ Вход подтверждён, можно вернуться в приложение.")
        return
    await m.answer("Привет! Здесь можно купить или продлить подписку, посмотреть инструкции по подключению "
                   "и написать в поддержку.\n\nЧтобы задать вопрос, просто напишите сообщение в этот чат.",
                   reply_markup=notify.app_button())


@dp.message(F.reply_to_message, F.from_user.id.in_(set(settings.admin_ids)))
async def admin_reply(m: Message):
    rm = m.reply_to_message
    async with Session() as s:
        tid = kv.get(f"adm:{m.chat.id}:{rm.message_id}")
        if not tid:
            tid = await s.scalar(select(TicketMessage.ticket_id).where(and_(
                TicketMessage.admin_chat_id == m.chat.id, TicketMessage.admin_message_id == rm.message_id)))
        if not tid:
            await m.reply("Не нашёл, к какому обращению относится это сообщение.")
            return
        t = await s.get(Ticket, tid)
        u = await s.get(User, t.user_id)
        text = m.text or m.caption or ""
        if text.strip().lower() in ("/close", "закрыть"):
            t.status = "closed"
            t.closed_at = __import__("datetime").datetime.now(__import__("datetime").timezone.utc)
            await s.commit()
            await m.reply(f"Обращение #{t.id} закрыто.")
            return
        s.add(TicketMessage(ticket_id=t.id, is_from_admin=True, text=text,
                            media_file_id=m.photo[-1].file_id if m.photo else None,
                            media_type="photo" if m.photo else None))
        t.status = "answered"
        await s.commit()
        ok = await notify.to_user(u, f"💬 <b>Ответ поддержки</b> (обращение #{t.id}):\n\n{notify.esc(text)}",
                                  notify.app_button("Открыть обращение", f"/support/{t.id}"),
                                  photo=m.photo[-1].file_id if m.photo else None)
    await m.reply("✅ Отправлено пользователю." if ok else
                  "Сохранено в кабинете, но в Telegram пользователю доставить не удалось.")


@dp.message(F.chat.type == "private")
async def user_message(m: Message):
    """Any free text from a user goes to their open ticket (or opens a new one)."""
    if m.from_user.id in settings.admin_ids and not m.reply_to_message:
        await m.answer("Чтобы ответить пользователю, используйте reply на его сообщение.")
        return
    text = m.text or m.caption or ""
    if not text and not m.photo:
        return
    async with Session() as s:
        u = await ensure_user(s, m)
        t = await s.scalar(select(Ticket).where(Ticket.user_id == u.id, Ticket.status != "closed")
                           .order_by(Ticket.updated_at.desc()))
        first = t is None
        if first:
            t = Ticket(user_id=u.id, title=(text[:60] or "Обращение из бота"))
            s.add(t)
            await s.flush()
        t.status = "open"
        msg = TicketMessage(ticket_id=t.id, text=text, media_file_id=m.photo[-1].file_id if m.photo else None,
                            media_type="photo" if m.photo else None)
        s.add(msg)
        await s.flush()
        from .routes.user import forward_to_admins
        await forward_to_admins(s, u, t, msg, first)
        if m.photo:
            for aid in settings.admin_ids:
                try:
                    await m.copy_to(aid)
                except Exception:
                    pass
    await m.answer("📨 Сообщение передано в поддержку, ответим здесь же." if first else "📨 Добавлено к обращению.")
