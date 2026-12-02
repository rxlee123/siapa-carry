import { Hono, type Context } from "hono";
import { defaultDisplayName, findOrCreateAccount, normalizeDisplayName } from "../auth/accounts.ts";
import { OAUTH_PROVIDERS, oauthClient, readIdToken, startOAuthAttempt, takeOAuthAttempt } from "../auth/oauth.ts";
import { endSession, isSafeReturnPath, safeReturnPath, startSession } from "../auth/session.ts";
import { ApiError, wantsJson } from "../http/errors.ts";
import { rateLimit } from "../http/rate-limit.ts";
import { LoginPage } from "../pages/login.tsx";
import type { AppEnv } from "../types.ts";

const SIGN_IN_FAILED = "sign_in_failed";

function failedSignIn(c: Context<AppEnv>, next?: string) {
  const query = new URLSearchParams({ error: SIGN_IN_FAILED });
  if (next) query.set("next", next);
  return c.redirect("/login?" + query.toString(), 303);
}

export function createAuthRoutes() {
  const routes = new Hono<AppEnv>();
  const limitSignIn = rateLimit({ name: "sign-in", limit: 20, windowMs: 60_000 });

  routes.get("/login", (c) => {
    const { config } = c.get("deps");
    const next = c.req.query("next");
    return c.html(
      <LoginPage
        locale={c.get("locale")}
        t={c.get("t")}
        account={c.get("account")}
        providers={OAUTH_PROVIDERS.filter((provider) => config[provider])}
        devLogin={config.devLogin}
        failed={c.req.query("error") === SIGN_IN_FAILED}
        next={isSafeReturnPath(next) ? next : undefined}
      />,
    );
  });

  for (const provider of OAUTH_PROVIDERS) {
    const path = "/auth/" + provider;
    routes.get(path, limitSignIn, async (c) => {
      const oauth = oauthClient(c.get("deps").config, provider);
      if (!oauth) return c.notFound();

      const { state, codeVerifier } = await startOAuthAttempt(c, provider, c.req.query("next"));
      const url = oauth.client.createAuthorizationURL(state, codeVerifier, ["openid", "profile"]);
      return c.redirect(url.toString());
    });

    routes.get(path + "/callback", limitSignIn, async (c) => {
      const deps = c.get("deps");
      const oauth = oauthClient(deps.config, provider);
      if (!oauth) return c.notFound();

      const attempt = await takeOAuthAttempt(c, provider);
      const code = c.req.query("code");
      if (!attempt || !code || c.req.query("error") !== undefined || c.req.query("error_description")) {
        return failedSignIn(c, attempt?.next);
      }

      let profile;
      try {
        const tokens = await oauth.client.validateAuthorizationCode(code, attempt.codeVerifier);
        profile = readIdToken(tokens.idToken(), oauth.clientId, deps.now());
      } catch {
        // Provider errors may include account details. Never pass them on or log them.
        return failedSignIn(c, attempt.next);
      }
      if (!profile) return failedSignIn(c, attempt.next);

      const account = findOrCreateAccount(deps, {
        provider,
        subject: profile.sub,
        displayName: defaultDisplayName(profile, c.get("t")),
      });
      startSession(c, account.id);
      return c.redirect(safeReturnPath(attempt.next), 303);
    });
  }

  routes.post("/auth/dev", limitSignIn, async (c) => {
    const deps = c.get("deps");
    if (!deps.config.devLogin) return c.notFound();

    const body = await readDevBody(c);
    const displayName = normalizeDisplayName(body?.displayName);
    if (!displayName) throw new ApiError(400, "invalid_display_name", "error.invalid_display_name");

    const account = findOrCreateAccount(deps, { provider: "dev", subject: displayName, displayName });
    startSession(c, account.id);
    const next = safeReturnPath(body?.next);
    return body?.redirect === false ? c.json({ next }) : c.redirect(next, 303);
  });

  routes.post("/auth/logout", (c) => {
    endSession(c);
    return wantsJson(c) ? c.json({ ok: true }) : c.redirect("/", 303);
  });

  return routes;
}

async function readDevBody(c: Context<AppEnv>) {
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  try {
    if (type === "application/json") return await c.req.json<{ displayName?: unknown; next?: unknown; redirect?: unknown } | null>();
    return await c.req.parseBody();
  } catch {
    throw new ApiError(400, "bad_request", "error.bad_request");
  }
}
