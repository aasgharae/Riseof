// Lease-based claiming for timer tables + dead-letter handling + notification outbox + generic events.
import { MAX_ATTEMPTS } from "./core.js";
const TABLES = new Set(["marches", "npc_marches", "npc_player_marches"]);

/** Atomically claim due rows. Two concurrent ticks can never get the same row. */
export async function claimDue(sql, table, { where, limit = 25, leaseSec = 90 }) {
  if (!TABLES.has(table)) throw new Error("bad_table");
  return sql.query(
    `UPDATE ${table} t SET locked_until=now()+($2::int*interval '1 second'), attempts=t.attempts+1 ` +
    `WHERE t.id IN (SELECT id FROM ${table} WHERE ${where} AND (locked_until IS NULL OR locked_until<now()) ` +
    `AND attempts<${MAX_ATTEMPTS} ORDER BY arrives_at LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING t.*`,
    [limit, leaseSec]);
}
export const releaseLease = (sql, table, id, err) => TABLES.has(table) &&
  sql.query(`UPDATE ${table} SET locked_until=NULL,last_error=$2 WHERE id=$1::uuid`, [id, err ? String(err).slice(0, 400) : null]);

/** Rows that failed MAX_ATTEMPTS times are poison pills: surface them, never retry forever. */
export const deadMarches = (sql) => sql.query(
  `SELECT id::text,'marches' AS tbl FROM marches WHERE attempts>=${MAX_ATTEMPTS} AND status IN ('traveling','returning')`);

export function enqueueNotice(telegramId, body, dedupeKey) {
  return { text: "INSERT INTO notification_outbox(dedupe_key,telegram_id,body) VALUES($1,$2::bigint,$3) ON CONFLICT(dedupe_key) DO NOTHING",
    values: [dedupeKey, telegramId, body] };
}
export async function notify(sql, telegramId, body, dedupeKey) {
  if (!telegramId) return;
  const q = enqueueNotice(telegramId, body, dedupeKey);
  await sql.query(q.text, q.values);
}
/** Sends pending notices with exponential backoff. A Telegram failure only affects this table. */
export async function flushOutbox(sql, send, { limit = 5 } = {}) {
  // Keep this queue deliberately small: Telegram sends and Neon writes both
  // consume Worker subrequests in the same scheduled invocation.
  const safeLimit = Math.max(1, Math.min(5, Number(limit) || 5));
  const rows = await sql.query(
    "UPDATE notification_outbox SET next_attempt_at=now()+interval '2 minutes' WHERE id IN (SELECT id FROM notification_outbox " +
    "WHERE status='pending' AND next_attempt_at<=now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id,telegram_id::text,body,attempts", [safeLimit]);
  const sentIds = [];
  for (const r of rows) {
    try {
      await send(r.telegram_id, r.body);
      sentIds.push(r.id);
    } catch (e) {
      const dead = r.attempts + 1 >= 6;
      await sql.query("UPDATE notification_outbox SET attempts=attempts+1,last_error=$2,status=$3,next_attempt_at=now()+(power(2,$4::int)*interval '1 minute') WHERE id=$1",
        [r.id, String(e?.message || e).slice(0, 300), dead ? "dead" : "pending", r.attempts + 1]);
    }
  }
  if (sentIds.length) {
    await sql.query(
      "UPDATE notification_outbox SET status='sent',sent_at=now() WHERE id IN (SELECT jsonb_array_elements_text($1::jsonb)::bigint)",
      [JSON.stringify(sentIds)]
    );
  }
  return sentIds.length;
}
