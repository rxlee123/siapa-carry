import { Hono } from "hono";
import { LandingPage } from "../pages/landing.tsx";
import type { AppEnv } from "../types.ts";

export const landingRoute = new Hono<AppEnv>();

landingRoute.get("/", (c) => {
  return c.html(<LandingPage locale={c.get("locale")} t={c.get("t")} account={c.get("account")} />);
});
