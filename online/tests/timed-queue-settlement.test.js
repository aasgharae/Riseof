import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("snapshot migration settles completed building upgrades under a player row lock", () => {
  const sql = read("../worker/migrations/027_settle_player_timers.sql");
  assert.match(sql, /CREATE OR REPLACE FUNCTION rise_settle_player_timers/);
  assert.match(sql, /FOR UPDATE OF p/);
  assert.match(sql, /jsonb_array_elements\(v_upgrades\)/);
  assert.match(sql, /finishAt/);
  assert.match(sql, /jsonb_set\(v_state, '\{buildings\}'/);
});

test("snapshot migration delivers completed training queue items exactly once", () => {
  const sql = read("../worker/migrations/027_settle_player_timers.sql");
  assert.match(sql, /FOR v_bar, v_queue IN SELECT key, value FROM jsonb_each\(v_training\)/);
  assert.match(sql, /WHILE jsonb_array_length\(v_queue\) > 0 LOOP/);
  assert.match(sql, /v_queue := v_queue - 0/);
  assert.match(sql, /ARRAY\['troops', v_tid\]/);
  assert.match(sql, /UPDATE players SET state = v_state/);
});

test("Worker snapshot settles resources and timed queues before returning state", () => {
  const worker = read("../worker/index.js");
  const snapshot = worker.slice(worker.indexOf('url.pathname === "/api/game/snapshot"'),
    worker.indexOf('url.pathname === "/api/game/battle-reports"'));
  assert.ok(snapshot.indexOf("rise_settle_resources") >= 0);
  assert.ok(snapshot.indexOf("rise_settle_player_timers") > snapshot.indexOf("rise_settle_resources"));
  assert.ok(snapshot.indexOf("rise_settle_player_timers") < snapshot.indexOf("SELECT p.id::text"));
});

test("online client never locally awards troops or building levels when timers expire", () => {
  const app = read("../../app.js");
  assert.match(app, /if\(u\.left<=0&&!ONLINE\?\.api\)/);
  assert.match(app, /if\(q\.left<=0&&!ONLINE\?\.api\)/);
});

test("online map refresh reads an authoritative snapshot independently of NPC refresh cadence", () => {
  const app = read("../../app.js");
  const refresh = app.slice(app.indexOf("async function refreshOnlineMap"), app.indexOf("refreshOnlineMap();\nsetInterval"));
  assert.match(refresh, /ONLINE\.api\.snapshot\('main'\)/);
  assert.ok(refresh.indexOf("ONLINE.api.snapshot('main')") < refresh.indexOf("if(Date.now()-serverNpcSyncAt>=60000)"));
});

test("player attack UI presents a timed march ETA instead of an instant battle", () => {
  const app = read("../../app.js");
  assert.match(app, /function pvpEta\(t\)/);
  assert.match(app, /t\.isRealPlayer\?formatDuration\(pvpEta\(t\)\)/);
  assert.match(app, /نیروها با زمان حرکت به مقصد می‌رسند/);
  assert.doesNotMatch(app, /نبرد فوری آزمایشی/);
});
