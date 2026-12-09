import { SEASON, BOSS_POS, SEASON_START_RESOURCES } from "./config.js";
export { BOSS_POS };

const DAY = 86400000;
export const newSeason = (id, now) => ({ id, start: now, end: now + SEASON.days * DAY, itemPool: SEASON.itemPool });

// Offline fallback only. Pirate invasion, rankings and rewards are server-owned.
export function finalizeSeason(S, now = Date.now()) {
  const result = {
    season: Number(S.season?.id) || 1,
    rank: null,
    total: 0,
    dmg: 0,
    label: "رویداد دزدان دریایی و پاداش فصل فقط در نسخه آنلاین ثبت می‌شود",
    gold: 0,
    emblems: 0
  };
  S.pastSeasons = Array.isArray(S.pastSeasons) ? S.pastSeasons : [];
  S.pastSeasons.unshift(result);
  S.pastSeasons.length = Math.min(S.pastSeasons.length, 8);
  S.resources = S.resources || {};
  for (const key of ["food", "wood", "stone", "iron"]) {
    S.resources[key] = Number(SEASON_START_RESOURCES[key]) || 0;
  }
  S.season = newSeason(result.season + 1, now);
  delete S.boss;
  return result;
}

export function ensureSeason(S, now = Date.now()) {
  const events = [];
  if (!S.season) S.season = newSeason(1, now);
  // Remove obsolete local giant-event state from older browser saves.
  if ("bossStart" in S.season) delete S.season.bossStart;
  if (S.boss) delete S.boss;
  if (now >= S.season.end) events.push({ type: "end", res: finalizeSeason(S, now) });
  return events;
}

export function fmtDur(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return days ? days + " روز " + hours + " ساعت"
    : hours ? hours + " ساعت " + minutes + " دقیقه"
    : minutes + " دقیقه " + (seconds % 60) + " ثانیه";
}
