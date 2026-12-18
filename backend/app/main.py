from fastapi import FastAPI

from .db import engine, Base
from . import models  # noqa: F401

app = FastAPI(title="Cors.Connect cabinet")


@app.on_event("startup")
async def _startup():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.create_all)


@app.get("/health")
async def health():
    return {"ok": True}
