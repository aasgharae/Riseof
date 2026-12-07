import { neon } from "@neondatabase/serverless";
import type { Env } from "./env.js";

const response = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      if (!env.DATABASE_URL) {
        return response({ ok: false, service: "rise-v2-rewrite", error: "database_not_configured" }, 503);
      }
      try {
        await neon(env.DATABASE_URL)`SELECT 1`;
        return response({ ok: true, service: "rise-v2-rewrite", environment: env.APP_ENV, database: "connected" });
      } catch {
        return response({ ok: false, service: "rise-v2-rewrite", error: "database_unavailable" }, 503);
      }
    }
    if (request.method === "GET" && env.ASSETS) return env.ASSETS.fetch(request);
    return response({ error: "not_found" }, 404);
  }
};
