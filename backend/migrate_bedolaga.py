"""Import / re-sync Bedolaga data into the cabinet DB.

Reads LEGACY_DSN (a restored copy of the Bedolaga DB, never the live one) and upserts
into DATABASE_URL by legacy_id, so it can be re-run any time before cutover.
Usage: python migrate_bedolaga.py
"""
import asyncio
import json
import os

import asyncpg

LEGACY = os.environ["LEGACY_DSN"]
TARGET = os.environ["DATABASE_URL"].replace("+asyncpg", "")


def ticket_status(s):
    s = (s or "").lower()
    return "closed" if s == "closed" else ("answered" if s == "answered" else "open")


async def main():
    src = await asyncpg.connect(LEGACY)
    dst = await asyncpg.connect(TARGET)
    stats = {}
    async with dst.transaction():
        # ---- users (keep Bedolaga ids so foreign keys stay simple)
        rows = await src.fetch("""select id, telegram_id, username, first_name, last_name, status, language,
            balance_kopeks, referred_by_id, email, email_verified, password_hash, google_id, remnawave_uuid,
            created_at, last_activity from users""")
        for r in rows:
            await dst.execute("""insert into users (id, legacy_id, telegram_id, username, first_name, last_name, status,
                  language, balance_kopeks, referred_by_id, email, email_verified, password_hash, google_id, remnawave_uuid,
                  created_at, last_activity, notify_reminders, bot_blocked, allow_remnawave_writes)
                values ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,lower($10),coalesce($11,false),$12,$13,$14,$15,$16,true,false,false)
                on conflict (id) do update set telegram_id=excluded.telegram_id, username=excluded.username,
                  first_name=excluded.first_name, last_name=excluded.last_name, status=excluded.status,
                  balance_kopeks=excluded.balance_kopeks, email=excluded.email, email_verified=excluded.email_verified,
                  password_hash=excluded.password_hash, google_id=excluded.google_id,
                  remnawave_uuid=excluded.remnawave_uuid, last_activity=excluded.last_activity""",
                r["id"], r["telegram_id"], r["username"], r["first_name"], r["last_name"],
                "blocked" if r["status"] == "blocked" else ("deleted" if r["status"] == "deleted" else "active"),
                r["language"] or "ru", r["balance_kopeks"] or 0, r["referred_by_id"], r["email"],
                r["email_verified"], r["password_hash"], r["google_id"], r["remnawave_uuid"],
                r["created_at"], r["last_activity"])
        stats["users"] = len(rows)

        # ---- default tariffs from Bedolaga settings (only if none yet)
        if not await dst.fetchval("select count(*) from tariffs"):
            st = {r["key"]: r["value"] for r in await src.fetch("select key, value from system_settings")}
            squad = st.get("SIMPLE_SUBSCRIPTION_SQUAD_UUID")
            traffic = int(st.get("DEFAULT_TRAFFIC_LIMIT_GB") or 0)
            devices = int(st.get("DEFAULT_DEVICE_LIMIT") or 5)
            for i, d in enumerate((30, 60, 90, 360)):
                price = st.get(f"PRICE_{d}_DAYS")
                if price:
                    await dst.execute("""insert into tariffs (name, period_days, price_kopeks, traffic_gb, device_limit,
                        squads, is_active, is_trial, sort) values ($1,$2,$3,$4,$5,$6::jsonb,true,false,$7)""",
                        f"{d} дней", d, int(price), traffic, devices, json.dumps([squad] if squad else []), i)
            await dst.execute("""insert into tariffs (name, period_days, price_kopeks, traffic_gb, device_limit, squads,
                is_active, is_trial, sort) values ('Пробный', $1, 0, $2, $3, $4::jsonb, true, true, 100)""",
                int(st.get("TRIAL_DURATION_DAYS") or 3), traffic, devices, json.dumps([squad] if squad else []))

        # ---- subscriptions (one per user in Bedolaga data)
        rows = await src.fetch("""select id, user_id, status, is_trial, start_date, end_date, traffic_limit_gb,
            traffic_used_gb, subscription_url, device_limit, connected_squads, remnawave_short_uuid, created_at
            from subscriptions order by end_date""")
        for r in rows:
            await dst.execute("""insert into subscriptions (legacy_id, user_id, status, is_trial, start_date, end_date,
                  traffic_limit_gb, traffic_used_bytes, device_limit, squads, subscription_url, remnawave_short_uuid, created_at)
                values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)
                on conflict (user_id) do update set legacy_id=excluded.legacy_id, status=excluded.status,
                  is_trial=excluded.is_trial, start_date=excluded.start_date, end_date=excluded.end_date,
                  traffic_limit_gb=excluded.traffic_limit_gb, traffic_used_bytes=excluded.traffic_used_bytes,
                  device_limit=excluded.device_limit, squads=excluded.squads,
                  subscription_url=excluded.subscription_url, remnawave_short_uuid=excluded.remnawave_short_uuid""",
                r["id"], r["user_id"], "active" if r["status"] == "active" else "expired", r["is_trial"],
                r["start_date"], r["end_date"], r["traffic_limit_gb"] or 0,
                int((r["traffic_used_gb"] or 0) * 1024 ** 3), r["device_limit"] or 5,
                json.dumps(r["connected_squads"] if not isinstance(r["connected_squads"], str) else json.loads(r["connected_squads"] or "[]")),
                r["subscription_url"], r["remnawave_short_uuid"], r["created_at"])
        stats["subscriptions"] = len(rows)

        # ---- transactions
        rows = await src.fetch("select * from transactions")
        for r in rows:
            await dst.execute("""insert into transactions (legacy_id, user_id, type, amount_kopeks, description,
                  payment_method, external_id, is_completed, created_at, completed_at)
                values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                on conflict (legacy_id) do update set is_completed=excluded.is_completed, completed_at=excluded.completed_at""",
                r["id"], r["user_id"], r["type"], r["amount_kopeks"], r["description"], r["payment_method"],
                r["external_id"], r["is_completed"], r["created_at"], r["completed_at"])
        stats["transactions"] = len(rows)

        # ---- platega payments
        rows = await src.fetch("select * from platega_payments")
        for r in rows:
            tx = await dst.fetchval("select id from transactions where legacy_id=$1", r["transaction_id"]) if r["transaction_id"] else None
            cb = r["callback_payload"]
            await dst.execute("""insert into payments (legacy_id, user_id, provider, external_id, amount_kopeks, status,
                  is_paid, redirect_url, callback_payload, transaction_id, created_at, paid_at)
                values ($1,$2,'platega',$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)
                on conflict (legacy_id) do update set status=excluded.status, is_paid=excluded.is_paid,
                  paid_at=excluded.paid_at, transaction_id=excluded.transaction_id""",
                r["id"], r["user_id"], r["platega_transaction_id"], r["amount_kopeks"], r["status"], r["is_paid"],
                r["redirect_url"], json.dumps(cb) if cb is not None and not isinstance(cb, str) else cb,
                tx, r["created_at"], r["paid_at"])
        stats["payments"] = len(rows)

        # ---- tickets
        rows = await src.fetch("select * from tickets")
        for r in rows:
            await dst.execute("""insert into tickets (legacy_id, user_id, title, status, created_at, updated_at, closed_at)
                values ($1,$2,$3,$4,$5,$6,$7)
                on conflict (legacy_id) do update set status=excluded.status, updated_at=excluded.updated_at,
                  closed_at=excluded.closed_at""",
                r["id"], r["user_id"], r["title"] or "Обращение", ticket_status(r["status"]),
                r["created_at"], r["updated_at"], r["closed_at"])
        stats["tickets"] = len(rows)
        rows = await src.fetch("select * from ticket_messages")
        for r in rows:
            tid = await dst.fetchval("select id from tickets where legacy_id=$1", r["ticket_id"])
            await dst.execute("""insert into ticket_messages (legacy_id, ticket_id, is_from_admin, text, media_file_id,
                  media_type, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (legacy_id) do nothing""",
                r["id"], tid, r["is_from_admin"], r["message_text"] or r["media_caption"] or "",
                r["media_file_id"], r["media_type"], r["created_at"])
        stats["ticket_messages"] = len(rows)

        # keep sequences above imported ids
        for t in ("users", "subscriptions", "transactions", "payments", "tickets", "ticket_messages", "tariffs"):
            await dst.execute(f"select setval(pg_get_serial_sequence('{t}','id'), greatest((select max(id) from {t}), 1))")

    # ---- reconciliation report
    rep = {
        "balance_legacy": await src.fetchval("select coalesce(sum(balance_kopeks),0) from users"),
        "balance_new": await dst.fetchval("select coalesce(sum(balance_kopeks),0) from users"),
        "active_subs_legacy": await src.fetchval("select count(*) from subscriptions where status='active'"),
        "active_subs_new": await dst.fetchval("select count(*) from subscriptions where status='active'"),
        "users_without_remnawave": await dst.fetchval("select count(*) from users where remnawave_uuid is null"),
        "tariffs": [dict(r) for r in await dst.fetch("select id, name, period_days, price_kopeks, traffic_gb, is_trial from tariffs order by sort")],
    }
    print(json.dumps({"imported": stats, "check": rep}, ensure_ascii=False, default=str, indent=1))


if __name__ == "__main__":
    asyncio.run(main())
