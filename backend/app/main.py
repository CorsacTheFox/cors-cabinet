import asyncio
import logging

from fastapi import FastAPI

from . import models  # noqa: F401
from .config import settings
from .db import Base, engine
from .routes import admin, auth, user

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("main")
app = FastAPI(title="Cors.Connect cabinet", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(auth.r)
app.include_router(user.r)
app.include_router(admin.r)
_tasks = []


@app.on_event("startup")
async def _startup():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.create_all)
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
