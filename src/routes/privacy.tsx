import { Hono } from "hono";
import { PrivacyPage } from "../pages/privacy.tsx";
import type { AppEnv } from "../types.ts";

export const privacyRoute = new Hono<AppEnv>();

privacyRoute.get("/privacy", (c) => {
  const { locale, t, account } = c.var;
  return c.html(<PrivacyPage locale={locale} t={t} account={account} />);
});
