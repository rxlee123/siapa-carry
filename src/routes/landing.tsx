import { Hono } from "hono";
import { listAccountGroups } from "../groups/store.ts";
import { LandingPage } from "../pages/landing.tsx";
import type { AppEnv } from "../types.ts";

export const landingRoute = new Hono<AppEnv>();

landingRoute.get("/", (c) => {
  const account = c.get("account");
  const groups = account ? listAccountGroups(c.get("deps").db, account.id, 2) : [];
  return c.html(<LandingPage locale={c.get("locale")} t={c.get("t")} account={account} groups={groups} />);
});
