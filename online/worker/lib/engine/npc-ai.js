// NPC / tribe behaviour: pure, seedable decisions. The worker only persists what these return.
export const FACTIONS = ["siah-jamegan", "daylamian", "espahbadan", "ziyarid", "bavandid"];
export const dist = (a, b) => Math.hypot(Number(a.x) - Number(b.x), Number(a.y) - Number(b.y));

/** Season progress 0..1 -> tribes get stronger as the season matures. */
export const seasonDay = (startedAt, now = Date.now()) => Math.max(0, Math.min(45, (now - new Date(startedAt).getTime()) / 86400e3));
export const powerCurve = (day) => 1 + 0.6 * Math.min(1, day / 45);

/** Garrison regrows toward (base * curve) by 8% of the gap-target per hour. Never above target. */
export function regrow(garrison = {}, base = {}, hours = 1, day = 0) {
  const out = { ...garrison }, k = powerCurve(day), step = Math.min(1, 0.08 * Math.max(0, hours));
  for (const [kind, b] of Object.entries(base)) {
    const target = Math.floor((Number(b) || 0) * k), cur = Number(out[kind]) || 0;
    if (cur < target) out[kind] = Math.min(target, cur + Math.max(1, Math.ceil(target * step)));
  }
  return out;
}

/** Revenge first (grudge < 24h and in power window), else nearest player in the window. */
export function pickRaidTarget({ npc, raidPower, players, now = Date.now() }) {
  const ok = players.filter(p => p.distance >= 8 && p.distance <= 110 && p.power > 0 && raidPower >= p.power * 0.55 && raidPower <= p.power * 1.8);
  const g = npc.ai_state?.grudge;
  if (g && now - new Date(g.at).getTime() < 24 * 3600e3) {
    const revenge = ok.find(p => p.playerId === g.playerId);
    if (revenge) return { target: revenge, reason: "revenge" };
  }
  ok.sort((a, b) => a.distance - b.distance);
  return ok[0] ? { target: ok[0], reason: "opportunity" } : null;
}

/** Regional wars: each season day-block a faction has one rival; it attacks the rival's border town. */
export function rivalOf(faction, seasonNumber, day) {
  const i = FACTIONS.indexOf(faction); if (i < 0) return null;
  const block = Math.floor(day / 9); // 5 blocks per season
  return FACTIONS[(i + 1 + ((seasonNumber + block) % 4)) % 5];
}
export function pickWarTarget({ source, candidates, sourcePower, seasonNumber = 1, day = 0 }) {
  const rival = rivalOf(source.faction_id, seasonNumber, day);
  const ok = candidates.filter(t => t.id !== source.id && t.faction_id !== source.faction_id && t.distance >= 4 && t.distance <= 70 && t.power <= sourcePower * 1.3);
  const front = ok.filter(t => t.faction_id === rival).sort((a, b) => a.distance - b.distance);
  return (front[0] || ok.sort((a, b) => a.distance - b.distance)[0]) || null;
}
