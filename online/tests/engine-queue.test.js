import test from "node:test";
import assert from "node:assert/strict";
import { claimDue, notify } from "../worker/lib/engine/queue.js";

test("claimDue uses leases, retries and SKIP LOCKED for supported timer tables", async () => {
  let call;
  const sql = { query: async (query, values) => { call = { query, values }; return []; } };
  await claimDue(sql, "marches", { where: "status='traveling' AND arrives_at<=now()", limit: 12, leaseSec: 90 });
  assert.match(call.query, /locked_until=now\(\)/);
  assert.match(call.query, /attempts=t\.attempts\+1/);
  assert.match(call.query, /FOR UPDATE SKIP LOCKED/);
  assert.deepEqual(call.values, [12, 90]);
});

test("claimDue rejects a table name outside its fixed allowlist", async () => {
  const sql = { query: async () => { throw new Error("must_not_query"); } };
  await assert.rejects(() => claimDue(sql, "players; DROP TABLE players", { where: "true" }), /bad_table/);
});

test("notifications are idempotent through a unique dedupe key", async () => {
  let call;
  const sql = { query: async (query, values) => { call = { query, values }; return []; } };
  await notify(sql, "123456789", "Battle report", "pvp:march-1:def");
  assert.match(call.query, /ON CONFLICT\(dedupe_key\) DO NOTHING/);
  assert.deepEqual(call.values, ["pvp:march-1:def", "123456789", "Battle report"]);
});
