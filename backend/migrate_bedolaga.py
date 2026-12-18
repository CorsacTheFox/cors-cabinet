"""Import / re-sync Bedolaga data into the cabinet DB.

Reads LEGACY_DSN (a restored copy of the Bedolaga DB, never the live one) and upserts
into DATABASE_URL by legacy_id, so it can be re-run any time before cutover.
Usage: python migrate_bedolaga.py
"""
import asyncio
import json
import os
import sys

import asyncpg

LEGACY = os.environ["LEGACY_DSN"]
TARGET = os.environ["DATABASE_URL"].replace("+asyncpg", "")


def ticket_status(s):
    s = (s or "").lower()
    return "closed" if s == "closed" else ("answered" if s == "answered" else "open")


async def legal(src, dst):
    """Documents and consent log. Texts already edited in the new cabinet are kept."""
    for key, q in (("legal_terms", "select content from service_rules where is_active and language='ru' order by id desc limit 1"),
                   ("legal_privacy", "select content from privacy_policies where is_enabled and language='ru' order by id desc limit 1")):
        text = await src.fetchval(q)
        if text:
            await dst.execute("insert into settings (key, value) values ($1, $2::jsonb) on conflict do nothing", key, json.dumps(text, ensure_ascii=False))
    n = 0
    for r in await src.fetch("select user_id, document, source, accepted_at from legal_consents"):
        res = await dst.execute("""insert into legal_consents (user_id, document, source, accepted_at)
            select $1, $2, $3, $4 where exists (select 1 from users where id=$1) on conflict do nothing""",
            r["user_id"], r["document"], r["source"][:32], r["accepted_at"])
        n += int(res.split()[-1])
    return n


async def promo_and_referrals(src, dst):
    """Discount groups, who invited whom, referral codes (old links keep working) and the earnings history."""
    for g in await src.fetch("select id, name, period_discounts, is_default from promo_groups"):
        d = g["period_discounts"]
        d = json.loads(d) if isinstance(d, str) else d
        await dst.execute("""insert into promo_groups (id, name, discounts, is_default) values ($1,$2,$3::jsonb,$4)
            on conflict (id) do update set name=excluded.name, discounts=excluded.discounts, is_default=excluded.is_default""",
            g["id"], g["name"], json.dumps(d or {}), g["is_default"])
    # effective group = highest priority among the assigned ones, as Bedolaga picks it
    rows = await src.fetch("""select u.id, u.referral_code, u.referred_by_id, u.referral_commission_percent, u.has_made_first_topup,
          coalesce((select g.id from user_promo_groups x join promo_groups g on g.id=x.promo_group_id
                    where x.user_id=u.id order by g.priority desc, g.id desc limit 1), u.promo_group_id) as grp from users u""")
    for r in rows:
        await dst.execute("""update users set referral_code=$2, referred_by_id=$3, referral_percent=$4,
            first_topup_done=$5, promo_group_id=$6 where id=$1""", r["id"], r["referral_code"], r["referred_by_id"],
            r["referral_commission_percent"], bool(r["has_made_first_topup"]), r["grp"])
    for r in await src.fetch("select user_id, autopay_enabled, autopay_period_days from subscriptions"):
        await dst.execute("update subscriptions set autopay=$2, autopay_days=$3 where user_id=$1", r["user_id"], bool(r["autopay_enabled"]), r["autopay_period_days"])
    earn = await src.fetch("select id, user_id, referral_id, amount_kopeks, reason, created_at from referral_earnings where amount_kopeks > 0")
    for r in earn:
        await dst.execute("""insert into referral_earnings (legacy_id, user_id, referral_id, amount_kopeks, reason, created_at)
            values ($1,$2,$3,$4,$5,$6) on conflict (legacy_id) do nothing""", *r.values())
    await dst.execute("select setval(pg_get_serial_sequence('promo_groups','id'), greatest((select max(id) from promo_groups), 1))")


async def promo_report(src, dst):
    q = {"referred": ("select count(*) from users where referred_by_id is not null",) * 2,
         "codes": ("select count(distinct referral_code) from users",) * 2,
         "first_topup_done": ("select count(*) from users where has_made_first_topup", "select count(*) from users where first_topup_done"),
         "autopay": ("select count(*) from subscriptions where autopay_enabled", "select count(*) from subscriptions where autopay"),
         "earned_kopeks": ("select coalesce(sum(amount_kopeks),0)::bigint from referral_earnings",) * 2}
    rep = {k: [await src.fetchval(a), await dst.fetchval(b)] for k, (a, b) in q.items()}
    rep["groups"] = [dict(r) for r in await dst.fetch("""select g.id, g.name, g.discounts, count(u.id) as users
        from promo_groups g left join users u on u.promo_group_id=g.id group by g.id order by g.id""")]
    return rep


async def main():
    src = await asyncpg.connect(LEGACY)
    dst = await asyncpg.connect(TARGET)
    stats = {}
    async with dst.transaction():
        # ---- users (keep Bedolaga ids so foreign keys stay simple)
        rows = await src.fetch("""select id, telegram_id, username, first_name, last_name, status, language,
            balance_kopeks, referred_by_id, email, email_verified, password_hash, google_id, remnawave_uuid,
            remnawave_id, has_had_paid_subscription, created_at, last_activity from users""")
        for r in rows:
            await dst.execute("""insert into users (id, legacy_id, telegram_id, username, first_name, last_name, status,
                  language, balance_kopeks, referred_by_id, email, email_verified, password_hash, google_id, remnawave_uuid,
                  created_at, last_activity, panel_id, trial_used, notify_reminders, bot_blocked, allow_remnawave_writes)
                values ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,lower($10),coalesce($11,false),$12,$13,$14,$15,$16,$17,$18,true,false,false)
                on conflict (id) do update set telegram_id=excluded.telegram_id, username=excluded.username,
                  first_name=excluded.first_name, last_name=excluded.last_name, status=excluded.status,
                  balance_kopeks=excluded.balance_kopeks, email=excluded.email, email_verified=excluded.email_verified,
                  password_hash=excluded.password_hash, google_id=excluded.google_id,
                  remnawave_uuid=excluded.remnawave_uuid, panel_id=excluded.panel_id, last_activity=excluded.last_activity""",
                r["id"], r["telegram_id"], r["username"], r["first_name"], r["last_name"],
                "blocked" if r["status"] == "blocked" else ("deleted" if r["status"] == "deleted" else "active"),
                r["language"] or "ru", r["balance_kopeks"] or 0, r["referred_by_id"], r["email"],
                r["email_verified"], r["password_hash"], r["google_id"], r["remnawave_uuid"],
                r["created_at"], r["last_activity"], r["remnawave_id"],
                bool(r["remnawave_id"]))  # anyone who had a panel user already had trial or purchase
        stats["users"] = len(rows)

        # ---- tariffs (Bedolaga tariffs table, keep ids)
        rows = await src.fetch("select * from tariffs")
        for r in rows:
            pp = r["period_prices"]; pp = json.loads(pp) if isinstance(pp, str) else pp
            sq = r["allowed_squads"]; sq = json.loads(sq) if isinstance(sq, str) else sq
            await dst.execute("""insert into tariffs (id, legacy_id, name, description, prices, traffic_gb, device_limit,
                  squads, is_active, trial_available, trial_days, sort)
                values ($1,$1,$2,$3,$4::jsonb,$5,$6,$7::jsonb,$8,$9,$10,$11)
                on conflict (id) do update set name=excluded.name, description=excluded.description,
                  prices=excluded.prices, traffic_gb=excluded.traffic_gb, device_limit=excluded.device_limit,
                  squads=excluded.squads, is_active=excluded.is_active, trial_available=excluded.trial_available""",
                r["id"], r["name"], r["description"], json.dumps(pp or {}), r["traffic_limit_gb"] or 0,
                r["device_limit"] or 5, json.dumps(sq or []), r["is_active"], r["is_trial_available"],
                r["trial_duration_days"] or 3, r["display_order"] or 0)
        stats["tariffs"] = len(rows)

        # ---- subscriptions (one per user in Bedolaga data)
        rows = await src.fetch("""select id, user_id, status, is_trial, start_date, end_date, traffic_limit_gb,
            traffic_used_gb, subscription_url, device_limit, connected_squads, remnawave_short_uuid, created_at, tariff_id
            from subscriptions order by end_date""")
        for r in rows:
            await dst.execute("""insert into subscriptions (legacy_id, user_id, status, is_trial, start_date, end_date,
                  traffic_limit_gb, traffic_used_bytes, device_limit, squads, subscription_url, remnawave_short_uuid, created_at, tariff_id)
                values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)
                on conflict (user_id) do update set legacy_id=excluded.legacy_id, status=excluded.status,
                  is_trial=excluded.is_trial, start_date=excluded.start_date, end_date=excluded.end_date,
                  traffic_limit_gb=excluded.traffic_limit_gb, traffic_used_bytes=excluded.traffic_used_bytes,
                  device_limit=excluded.device_limit, squads=excluded.squads,
                  subscription_url=excluded.subscription_url, remnawave_short_uuid=excluded.remnawave_short_uuid, tariff_id=excluded.tariff_id""",
                r["id"], r["user_id"], "active" if r["status"] == "active" else "expired", r["is_trial"],
                r["start_date"], r["end_date"], r["traffic_limit_gb"] or 0,
                int((r["traffic_used_gb"] or 0) * 1024 ** 3), r["device_limit"] or 5,
                json.dumps(r["connected_squads"] if not isinstance(r["connected_squads"], str) else json.loads(r["connected_squads"] or "[]")),
                r["subscription_url"], r["remnawave_short_uuid"], r["created_at"], r["tariff_id"])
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

        await promo_and_referrals(src, dst)
        stats["consents"] = await legal(src, dst)

        # sessions: apps keep the same refresh token, we store the same sha256
        for r in await src.fetch("""select user_id, token_hash, expires_at, created_at from cabinet_refresh_tokens
                                    where revoked_at is null and expires_at > now() and length(token_hash)=64"""):
            await dst.execute("""insert into refresh_tokens (user_id, token_hash, expires_at, created_at, revoked)
                values ($1,$2,$3,$4,false) on conflict (token_hash) do nothing""", *r.values())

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
        "tariffs": [dict(r) for r in await dst.fetch("select id, name, prices, device_limit, squads, trial_available from tariffs order by id")],
        "users_with_panel_id": await dst.fetchval("select count(*) from users where panel_id is not null"),
    }
    rep["promo_referral_legacy_vs_new"] = await promo_report(src, dst)
    print(json.dumps({"imported": stats, "check": rep}, ensure_ascii=False, default=str, indent=1))


async def extras_only():
    src, dst = await asyncpg.connect(LEGACY), await asyncpg.connect(TARGET)
    async with dst.transaction():
        print("consents imported:", await legal(src, dst))
        await promo_and_referrals(src, dst)
    print(json.dumps(await promo_report(src, dst), ensure_ascii=False))
    print([dict(r) for r in await dst.fetch("select key, length(value #>> '{}') as chars from settings where key like 'legal_%'")])


if __name__ == "__main__":
    asyncio.run(extras_only() if "--extras-only" in sys.argv else main())
