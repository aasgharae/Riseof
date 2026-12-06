import test from "node:test";
import assert from "node:assert/strict";
import { createSession, verifySession } from "../worker/lib/session.js";

test("creates and verifies a signed session", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const claims = await verifySession(token, "s".repeat(40));
  assert.equal(claims.sub, "00000000-0000-4000-8000-000000000001");
  assert.equal(claims.tg, "123456789");
});
test("rejects altered session token", async () => {
  const token = await createSession({ sub:"00000000-0000-4000-8000-000000000001", tg:"123456789" }, "s".repeat(40));
  const altered = (token[0] === "A" ? "B" : "A") + token.slice(1);
  assert.equal(await verifySession(altered, "s".repeat(40)), null);
});
test("rejects a short session secret", async () => {
  await assert.rejects(() => createSession({ sub:"x", tg:"1" }, "short"), /session_secret_too_short/);
});

test("worker does not crash on a malformed Origin header", async (t) => {
  let worker;
  try { worker = (await import("../worker/index.js")).default; }
  catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") return t.skip("online dependencies are not installed (run npm install in online/)");
    throw error;
  }
  const env = { APP_ORIGIN: "https://example.github.io" };
  for (const origin of ["null", "not a url", "://"]) {
    const response = await worker.fetch(new Request("https://api.test/api/health", { headers: { Origin: origin } }), env, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
  const ok = await worker.fetch(new Request("https://api.test/api/health", { headers: { Origin: "https://example.github.io" } }), env, {});
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://example.github.io");
});
