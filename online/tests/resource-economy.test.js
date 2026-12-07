import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const worker = read("../worker/index.js");
const app = read("../../app.js");
const api = read("../../frontend-ts/src/online/api.ts");
const migration = read("../worker/migrations/018_resource_economy_shop.sql");
const settlementFix = read("../worker/migrations/019_resource_settlement_precision.sql");
const retroactiveFix = read("../worker/migrations/020_prevent_retroactive_resource_grants.sql");

test("online mine income is settled by server timestamps, with a 30-day ceiling and no storage cap", () => {
  assert.match(migration, /LEAST\(2592000,EXTRACT\(EPOCH FROM \(v_now-v_last\)\)\)/);
  assert.match(settlementFix, /EXCEPTION WHEN others THEN/);
  assert.match(settlementFix, /v_elapsed:=floor\(GREATEST\(0,LEAST\(2592000,v_raw_elapsed\)\)\)/);
  assert.match(settlementFix, /v_elapsed:=floor\(GREATEST\(0,LEAST\(2592000,v_raw_elapsed\)\)\)/);
  assert.match(settlementFix, /v_raw_elapsed<0 OR v_raw_elapsed>=2592000/);
  assert.match(migration, /sum\(\(b->>'level'\)::numeric\*10\).*farm/);
  assert.match(migration, /sum\(\(b->>'level'\)::numeric\*8\).*lumber/);
  assert.match(migration, /sum\(\(b->>'level'\)::numeric\*6\).*quarry/);
  assert.match(migration, /sum\(\(b->>'level'\)::numeric\*4\).*ironmine/);
  assert.match(worker, /rise_settle_resources\(\$1::uuid,\$2::text\)/);
  assert.match(app, /if\(!ONLINE\?\.snapshot\?\.resourceAuthority\)for\(const b of S\.buildings\)/);
});


test("first resource settlement never pays retroactive production to legacy players", () => {
  assert.match(retroactiveFix, /v_last:=v_now/);
  assert.match(retroactiveFix, /v_last:=v_now;/);
  assert.doesNotMatch(retroactiveFix, /v_last:=v_player\.created_at/);
  assert.match(retroactiveFix, /v_raw_elapsed:=EXTRACT\(EPOCH FROM \(v_now-v_last\)\)/);
  assert.match(retroactiveFix, /v_state:=jsonb_set\(v_state,'\{lastTickAt\}',to_jsonb\(v_now::text\),true\)/);
});

test("server ignores client resource deltas and protects authoritative mines and queues", () => {
  const sync = worker.slice(worker.indexOf('url.pathname === "/api/game/state/sync"'), worker.indexOf('url.pathname === "/api/game/state/import"'));
  assert.doesNotMatch(sync, /resourceDelta/);
  assert.match(sync, /next\.resources=current\.resources/);
  assert.match(sync, /next\.buildings=current\.buildings/);
  assert.match(sync, /next\.lastTickAt=current\.lastTickAt/);
  assert.match(api, /resourceDelta/); // Sent only for compatibility with older Worker versions.
  assert.match(worker, /resourceAuthority: true/);
});

test("resource shop has three fixed packages for all four resources and Stars remain disabled", () => {
  for (const key of ["food","wood","stone","iron"]) {
    const match = app.match(new RegExp("key:'"+key+"'.*?packs:\\[(.*?)\\]"));
    assert.ok(match, "missing packages for "+key);
    assert.equal((match[1].match(/amount:/g)||[]).length,3);
  }
  assert.match(app,/خرید سکه با Telegram Stars/);
  assert.match(app,/فعلاً غیرفعال/);
  assert.match(app,/resourceAuthority\?\x27disabled/);
  assert.match(migration,/CREATE OR REPLACE FUNCTION rise_buy_resource_pack/);
  assert.match(migration,/PRIMARY KEY\(player_id,request_id\)/);
  assert.match(migration,/resource_shop/);
});

test("displayed package prices exactly match server-side prices", () => {
  const prices = {
    food: [[50000,80],[150000,210],[500000,600]],
    wood: [[50000,90],[150000,240],[500000,680]],
    stone: [[50000,110],[150000,290],[500000,820]],
    iron: [[50000,130],[150000,340],[500000,960]]
  };
  for (const [resource, packs] of Object.entries(prices)) {
    for (const [amount, price] of packs) {
      assert.match(app, new RegExp("key:'"+resource+"'.*?amount:"+amount+",price:"+price));
      const serverPriceLine = migration.split("\n").find(line => line.includes("WHEN '"+resource+"' THEN"));
      assert.ok(serverPriceLine?.includes("WHEN "+amount+" THEN "+price), "server price mismatch: "+resource+" "+amount);
    }
  }
});

test("resource pack prices are validated on the server, not trusted from the client", () => {
  for (const amount of [50000,150000,500000]) assert.ok(migration.includes("WHEN "+amount+" THEN"));
  assert.match(worker,/rise_buy_resource_pack\(\$1::uuid,\$2::text,\$3::uuid,\$4::text,\$5::bigint\)/);
});


test("instant training computes its duration before charging gold", () => {
  const fix = read("../worker/migrations/025_fix_instant_training_gold_cost.sql");
  const duration = fix.indexOf("v_seconds := ceil(COALESCE((v_cost->>'time')::numeric,20)*power(v_count,0.7)/(1+v_level*0.22)*10);");
  const instant = fix.indexOf("IF COALESCE((p_payload->>'instant')::boolean,false) THEN");
  assert.ok(duration >= 0 && instant > duration, "training duration must be initialized before the instant branch");
});
