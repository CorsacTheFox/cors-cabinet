import logging
from email.message import EmailMessage

import aiosmtplib

from .config import settings

log = logging.getLogger("mail")


async def send(to: str, subject: str, text: str):
    if not settings.SMTP_HOST:
        log.warning("SMTP not configured; mail to %s: %s", to, text)
        return
    m = EmailMessage()
    m["From"] = f"{settings.SMTP_FROM_NAME} <{settings.SMTP_FROM_EMAIL}>"
    m["To"] = to
    m["Subject"] = subject
    m.set_content(text)
    await aiosmtplib.send(m, hostname=settings.SMTP_HOST, port=settings.SMTP_PORT, username=settings.SMTP_USER,
                          password=settings.SMTP_PASSWORD, start_tls=settings.SMTP_PORT == 587,
                          use_tls=settings.SMTP_PORT == 465, timeout=20)
