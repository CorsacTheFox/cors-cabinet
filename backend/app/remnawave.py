"""Minimal Remnawave client (panel 3.x: users addressed by numeric id)."""
from datetime import datetime

import httpx

from .config import settings


class PanelError(RuntimeError):
    pass


class Panel:
    def __init__(self):
        self.c = httpx.AsyncClient(base_url=settings.REMNAWAVE_API_URL.rstrip("/"), timeout=20,
                                   headers={"Authorization": f"Bearer {settings.REMNAWAVE_API_KEY}"})

    async def _req(self, method: str, path: str, **kw):
        r = await self.c.request(method, path, **kw)
        if r.status_code == 404:
            return None
        if r.status_code >= 400:
            raise PanelError(f"{method} {path}: {r.status_code} {r.text[:300]}")
        d = r.json()
        return d.get("response", d) if isinstance(d, dict) else d

    async def get_user(self, panel_id: int) -> dict | None:
        return await self._req("GET", f"/api/users/{panel_id}")

    async def create_user(self, *, username: str, expire_at: datetime, traffic_gb: int, device_limit: int,
                          squads: list[str], telegram_id: int | None, email: str | None, description: str) -> dict:
        body = {"username": username, "status": "ACTIVE", "expireAt": expire_at.isoformat(),
                "trafficLimitBytes": traffic_gb * 1024 ** 3, "trafficLimitStrategy": "MONTH",
                "hwidDeviceLimit": device_limit, "activeInternalSquads": squads, "description": description}
        if telegram_id:
            body["telegramId"] = telegram_id
        if email:
            body["email"] = email
        return await self._req("POST", "/api/users", json=body)

    async def update_user(self, panel_id: int, **fields) -> dict:
        return await self._req("PATCH", "/api/users", json={"id": panel_id, **fields})

    async def devices(self, panel_id: int) -> list[dict]:
        d = await self._req("GET", f"/api/hwid/devices/{panel_id}")
        return (d or {}).get("devices", [])

    async def delete_device(self, panel_id: int, hwid: str):
        return await self._req("POST", "/api/hwid/devices/delete", json={"userId": panel_id, "hwid": hwid})


panel = Panel()
