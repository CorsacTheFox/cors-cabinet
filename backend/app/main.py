import asyncio
import logging

from fastapi import FastAPI

from . import models  # noqa: F401
from .config import settings
from .db import Base, engine
from .routes import admin, auth, compat, user

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("main")
app = FastAPI(title="Cors.Connect cabinet", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(auth.r)
app.include_router(user.r)
app.include_router(admin.r)
app.include_router(compat.r)
_tasks = []

# create_all only creates missing tables; columns added later go here
ADD_COLUMNS = (
    "alter table users add column if not exists referral_code varchar(64)",
    "alter table users add column if not exists referral_percent integer",
    "alter table users add column if not exists first_topup_done boolean not null default false",
    "alter table users add column if not exists promo_group_id integer",
    "alter table subscriptions add column if not exists autopay boolean not null default false",
    "alter table subscriptions add column if not exists autopay_days integer",
    "create unique index if not exists users_referral_code_key on users (referral_code)",
)


@app.on_event("startup")
async def _startup():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.create_all)
        for q in ADD_COLUMNS:
            await c.exec_driver_sql(q)
    from . import scheduler
    _tasks.append(asyncio.create_task(scheduler.loop()))
    if settings.BOT_TOKEN:
        from .bot import dp
        from .notify import bot
        _tasks.append(asyncio.create_task(dp.start_polling(bot, handle_signals=False)))
    log.info("started, TEST_MODE=%s", settings.TEST_MODE)


@app.get("/api/health")
async def health():
    return {"ok": True, "test_mode": settings.TEST_MODE}
