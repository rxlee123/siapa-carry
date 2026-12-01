import { Hono } from "hono";
import type { AppEnv } from "../types.ts";

export const healthzRoute = new Hono<AppEnv>();

healthzRoute.get("/healthz", (c) => {
  const row = c.get("deps").db.query<{ ok: number }, []>("SELECT 1 AS ok").get();
  if (!row || row.ok !== 1) return c.json({ ok: false }, 503);
  return c.json({ ok: true });
});
