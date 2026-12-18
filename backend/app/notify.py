"""Outgoing Telegram messages: to users and to admins (DM)."""
import logging

from aiogram import Bot
from aiogram.client.default import DefaultBotProperties
from aiogram.exceptions import TelegramForbiddenError, TelegramBadRequest
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo

from .config import settings

log = logging.getLogger("notify")
bot = Bot(settings.BOT_TOKEN, default=DefaultBotProperties(parse_mode="HTML")) if settings.BOT_TOKEN else None


def app_button(text: str = "Открыть кабинет", path: str = "/") -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
        text=text, web_app=WebAppInfo(url=settings.PUBLIC_URL.rstrip("/") + path))]])


async def to_user(user, text: str, kb=None, photo: str | None = None) -> bool | None:
    """True = sent, False = user blocked the bot (caller marks bot_blocked), None = other error / no telegram."""
    if not bot or not user.telegram_id:
        return None
    try:
        if photo:
            await bot.send_photo(user.telegram_id, photo, caption=text, reply_markup=kb)
        else:
            await bot.send_message(user.telegram_id, text, reply_markup=kb, disable_web_page_preview=True)
        return True
    except TelegramForbiddenError:
        return False
    except TelegramBadRequest as e:
        if "chat not found" in str(e).lower():
            return False
        log.warning("send to %s failed: %s", user.telegram_id, e)
        return None
    except Exception as e:  # network etc.
        log.warning("send to %s failed: %s", user.telegram_id, e)
        return None


async def to_admins(text: str, kb=None) -> list[tuple[int, int]]:
    """Returns [(chat_id, message_id)] so support replies can be mapped back."""
    sent = []
    if not bot:
        return sent
    for aid in settings.admin_ids:
        try:
            m = await bot.send_message(aid, text, reply_markup=kb, disable_web_page_preview=True)
            sent.append((aid, m.message_id))
        except Exception as e:
            log.warning("admin %s notify failed: %s", aid, e)
    return sent


def esc(s) -> str:
    return str(s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def who(user) -> str:
    parts = [f"#{user.id}"]
    if user.username:
        parts.append("@" + user.username)
    elif user.first_name:
        parts.append(esc(user.first_name))
    if user.email:
        parts.append(esc(user.email))
    if user.telegram_id:
        parts.append(f"tg:{user.telegram_id}")
    return " · ".join(parts)
