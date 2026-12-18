"""Platega API: create SBP/card payment, read status. Auth = X-MerchantId / X-Secret headers."""
import hmac

import httpx

from .config import settings

BASE = "https://app.platega.io"


def _headers():
    return {"X-MerchantId": settings.PLATEGA_MERCHANT_ID, "X-Secret": settings.PLATEGA_SECRET}


async def create(*, amount_kopeks: int, method: int, description: str, payload: str, user_id: int,
                 user_name: str, return_url: str, failed_url: str) -> dict:
    body = {"paymentMethod": method,
            "paymentDetails": {"amount": round(amount_kopeks / 100, 2), "currency": "RUB"},
            "description": description[:64], "return": return_url, "failedUrl": failed_url,
            "payload": payload, "metadata": {"userId": str(user_id), "userName": user_name[:64]}}
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(f"{BASE}/transaction/process", json=body, headers=_headers())
        r.raise_for_status()
        return r.json()  # {transactionId, redirect, status, ...}


async def get(transaction_id: str) -> dict | None:
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.get(f"{BASE}/transaction/{transaction_id}", headers=_headers())
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()


def webhook_authentic(headers) -> bool:
    return (hmac.compare_digest(headers.get("x-merchantid", ""), settings.PLATEGA_MERCHANT_ID)
            and hmac.compare_digest(headers.get("x-secret", ""), settings.PLATEGA_SECRET))
