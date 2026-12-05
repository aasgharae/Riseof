// Seasons: 45-day cycles per independent world. closeSeason is idempotent (winner of the
// closed_at CAS does all the work; everyone else gets {already:true}).
export const SEASON_DAYS = 45;
export const REWARD_TABLE = [ // [maxRank, gold, honorTitle|null, skin|null]
  [1, 5000, "فرمانروای فصل", "crown"], [2, 3000, "نایب‌فرمانروا", "crown"], [3, 2000, "سومین قدرت فصل", "crown"],
  [10, 1000, "ده قدرت برتر", "banner"], [50, 300, null, null], [Infinity, 50, null, null]
];
export const rewardFor = (rank) => REWARD_TABLE.find(r => rank <= r[0]);
export const scoreOf = (power, kills) => Math.floor((Number(power) || 0) / 100) + (Number(kills) || 0) * 10;

export async function ensureSeasonRow(sql, world) {
  await sql.query("INSERT INTO seasons(world_id,number,started_at,ends_at) VALUES($1::uuid,$2,$3::timestamptz,$4::timestamptz) ON CONFLICT(world_id,number) DO NOTHING",
    [world.id, world.season_number, world.season_started_at, world.season_ends_at]);
  return (await sql.query("SELECT id::text,number,ends_at,closed_at,standings_frozen_at,settlement_started_at,settlement_ends_at FROM seasons WHERE world_id=$1::uuid AND number=$2", [world.id, world.season_number]))[0];
}

export async function closeSeason(sql, worldId, { regarrison, force = false, nextDays = SEASON_DAYS } = {}) {
  const [world] = await sql.query("SELECT id::text,season_number,season_started_at,season_ends_at,(season_ends_at<=now()) AS over FROM worlds WHERE id=$1::uuid", [worldId]);
  if (!world) return { skipped: "no_world" };
  if (!world.over && !force) return { skipped: "not_over" };
  if (!Number.isSafeInteger(nextDays) || nextDays < 1 || nextDays > 90) throw new Error("invalid_next_season_days");
  const season = await ensureSeasonRow(sql, world);
  // Lease, not a "done" flag: a crashed run lets the next tick resume. closed_at is only set in the final atomic step.
  const lease = await sql.query("UPDATE seasons SET closing_until=now()+interval '3 minutes' WHERE id=$1::uuid AND closed_at IS NULL AND (closing_until IS NULL OR closing_until<now()) RETURNING id::text", [season.id]);
  if (!lease.length) return { already: true };
  const sid = season.id;
  // 1) Freeze the final competitive standings exactly once at the 45-day boundary.
  // The snapshot and frozen marker are one SQL statement, so a crash cannot admit late joiners.
  if (!season.standings_frozen_at) {
    await sql.query(
      "WITH frozen AS (UPDATE seasons SET standings_frozen_at=COALESCE(standings_frozen_at,now())," +
      "settlement_started_at=COALESCE(settlement_started_at,now())," +
      "settlement_ends_at=COALESCE(settlement_ends_at,ends_at+interval '1 day') " +
      "WHERE id=$1::uuid AND standings_frozen_at IS NULL RETURNING id) " +
      "INSERT INTO season_scores(season_id,player_id,display_name,rank,power,kills,score) " +
      "SELECT frozen.id,q.id,q.display_name,row_number() OVER (ORDER BY q.sc DESC,q.id),q.pw,q.kl,q.sc " +
      "FROM frozen CROSS JOIN (SELECT id,display_name," +
      "COALESCE((state#>>'{leaderboard,power}')::bigint,0) pw," +
      "COALESCE((state#>>'{leaderboard,kills}')::bigint,0) kl," +
      "COALESCE((state#>>'{leaderboard,power}')::bigint,0)/100+" +
      "COALESCE((state#>>'{leaderboard,kills}')::bigint,0)*10 sc " +
      "FROM players WHERE world_id=$2::uuid) q ON CONFLICT DO NOTHING", [sid, worldId]);
  }
  // 2) pay each player in ONE statement: marker + wallet + ledger commit together or not at all
  const unpaid = await sql.query("SELECT player_id::text,rank FROM season_scores WHERE season_id=$1::uuid AND reward_paid_at IS NULL ORDER BY rank", [sid]);
  for (const r of unpaid) {
    const [, gold, title, skin] = rewardFor(Number(r.rank));
    const skinId = skin ? `s${season.number}-${skin}` : null;
    await sql.query(
      "WITH mark AS (UPDATE season_scores SET reward_gold=$3,skin_id=$4,reward_paid_at=now() WHERE season_id=$1::uuid AND player_id=$2::uuid AND reward_paid_at IS NULL RETURNING player_id), " +
      "w AS (INSERT INTO wallets(player_id,gold) SELECT player_id,$3 FROM mark ON CONFLICT(player_id) DO UPDATE SET gold=wallets.gold+$3,updated_at=now() RETURNING player_id,gold), " +
      "l AS (INSERT INTO gold_ledger(player_id,delta,balance_after,reason,reference_id) SELECT player_id,$3,gold,'season_reward',$5 FROM w RETURNING id), " +
      "h AS (INSERT INTO season_honors(season_id,player_id,title,rank) SELECT $1::uuid,player_id,$6,$7 FROM mark WHERE $6::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING id), " +
      "k AS (INSERT INTO player_skins(player_id,skin_id,season_number) SELECT player_id,$4,$8 FROM mark WHERE $4::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING skin_id) " +
      "SELECT (SELECT count(*) FROM l) AS paid",
      [sid, r.player_id, gold, skinId, "season:" + sid, title, r.rank, season.number]);
  }
  const remaining = await sql.query("SELECT count(*)::int AS n FROM season_scores WHERE season_id=$1::uuid AND reward_paid_at IS NULL", [sid]);
  if (Number(remaining[0]?.n) > 0) {
    await sql.query("UPDATE seasons SET closing_until=NULL WHERE id=$1::uuid AND closed_at IS NULL", [sid]);
    return { settling: season.number, unpaid: Number(remaining[0].n) };
  }
  // 3) Build fresh NPC garrisons, then atomically archive winners, wipe season-only
  // records, reset every player and advance the world. Permanent wallets/cosmetics stay.
  const npcs = await sql.query("SELECT id,level FROM npc_settlements WHERE world_id=$1::uuid ORDER BY id", [worldId]);
  const npcResets = npcs.map(n => {
    const g = regarrison ? regarrison(n.id, Number(n.level) || 1) : { garrison: {}, loot: {} };
    return { id: n.id, garrison: g.garrison || {}, loot: g.loot || {} };
  });
  const finalized = await sql.query(
    "SELECT rise_finalize_season($1::uuid,$2::uuid,$3::int,$4::jsonb) AS result",
    [worldId, sid, nextDays, JSON.stringify(npcResets)]
  );
  const result = finalized[0]?.result || {};
  return { ...result, season: season.number };
}

export async function runSeasons(sql, opts) {
  const due = await sql.query("SELECT id::text FROM worlds WHERE status='active' AND season_ends_at<=now()");
  const out = [];
  for (const w of due) out.push(await closeSeason(sql, w.id, opts));
  return out;
}
export async function seasonStandings(sql, worldId, limit = 50) {
  const [w] = await sql.query("SELECT season_number,season_started_at,season_ends_at FROM worlds WHERE id=$1::uuid", [worldId]);
  if (!w) return { season: null, board: [] };
  const [frozen] = await sql.query(
    "SELECT id::text,standings_frozen_at,settlement_started_at,settlement_ends_at FROM seasons WHERE world_id=$1::uuid AND number=$2",
    [worldId, w.season_number]);
  if (frozen?.standings_frozen_at) {
    const rows = await sql.query(
      "SELECT player_id::text AS player_id,display_name,rank,power,kills,score FROM season_scores WHERE season_id=$1::uuid ORDER BY rank LIMIT $2",
      [frozen.id, Math.max(1, Math.min(100, Number(limit) || 50))]);
    return { season: { ...w, settling: true, settlement_started_at: frozen.settlement_started_at, settlement_ends_at: frozen.settlement_ends_at },
      board: rows.map(r => ({ ...r, rank: Number(r.rank), power: Number(r.power), kills: Number(r.kills), score: Number(r.score) })) };
  }
  const rows = await sql.query(
    "SELECT id::text AS player_id,display_name,COALESCE((state#>>'{leaderboard,power}')::bigint,0) power,COALESCE((state#>>'{leaderboard,kills}')::bigint,0) kills FROM players WHERE world_id=$1::uuid", [worldId]);
  const board = rows.map(r => ({ ...r, score: scoreOf(r.power, r.kills) })).sort((a, b) => b.score - a.score).slice(0, limit).map((r, i) => ({ rank: i + 1, ...r }));
  return { season: w, board };
}
