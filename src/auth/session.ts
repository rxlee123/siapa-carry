import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { ApiError } from "../http/errors.ts";
import { randomToken, sha256Hex } from "../ids.ts";
import type { AppEnv, Deps } from "../types.ts";
import type { Account, Provider } from "./accounts.ts";

export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_SEEN_EVERY_MS = 60 * 60 * 1000;

/** `__Host-` cookies must be Secure, so plain-http development uses a plain name. */
export function sessionCookieName(deps: Pick<Deps, "config">): string {
  return isSecure(deps) ? "__Host-sc_session" : "sc_session";
}

export function isSecure(deps: Pick<Deps, "config">): boolean {
  return deps.config.publicUrl.startsWith("https://");
}

/** Creates a session and sets its cookie. Only the token's SHA-256 is stored. */
export function startSession(c: Context<AppEnv>, accountId: number): void {
  const deps = c.get("deps");
  const token = randomToken(32);
  const now = deps.now();
  const expires = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
  deps.db
    .query(
      "INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES ($hash, $accountId, $now, $expires)",
    )
    .run({ hash: sha256Hex(token), accountId, now: now.toISOString(), expires: expires.toISOString() });
  setCookie(c, sessionCookieName(deps), token, {
    path: "/",
    httpOnly: true,
    secure: isSecure(deps),
    sameSite: "Lax",
    expires,
  });
}

/** Deletes the current session (if any) and clears its cookie. */
export function endSession(c: Context<AppEnv>): void {
  const deps = c.get("deps");
  const name = sessionCookieName(deps);
  const token = getCookie(c, name);
  if (token) deps.db.query("DELETE FROM sessions WHERE token_hash = $hash").run({ hash: sha256Hex(token) });
  deleteCookie(c, name, { path: "/", secure: isSecure(deps) });
}

type SessionRow = {
  account_id: number;
  expires_at: string;
  provider: Provider;
  display_name: string;
  created_at: string;
  last_seen_at: string;
};

/** Sets `c.var.account` to the signed-in account, or null. Expired sessions are deleted. */
export function sessionMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set("account", null);
    const deps = c.get("deps");
    const token = getCookie(c, sessionCookieName(deps));
    if (token) {
      const hash = sha256Hex(token);
      const row = deps.db
        .query<SessionRow, { hash: string }>(
          `SELECT s.account_id, s.expires_at, a.provider, a.display_name, a.created_at, a.last_seen_at
           FROM sessions s JOIN accounts a ON a.id = s.account_id
           WHERE s.token_hash = $hash`,
        )
        .get({ hash });
      const now = deps.now();
      if (row && Date.parse(row.expires_at) > now.getTime()) {
        c.set("account", {
          id: row.account_id,
          provider: row.provider,
          displayName: row.display_name,
          createdAt: row.created_at,
        });
        if (now.getTime() - Date.parse(row.last_seen_at) > LAST_SEEN_EVERY_MS) {
          deps.db
            .query("UPDATE accounts SET last_seen_at = $now WHERE id = $id")
            .run({ now: now.toISOString(), id: row.account_id });
        }
      } else if (row) {
        deps.db.query("DELETE FROM sessions WHERE token_hash = $hash").run({ hash });
      }
    }
    await next();
  };
}

/** The signed-in account, or ApiError 401 `sign_in_required`. Use in /api handlers. */
export function requireAccount(c: Context<AppEnv>): Account {
  const account = c.get("account");
  if (!account) throw new ApiError(401, "sign_in_required", "error.sign_in_required");
  return account;
}

/** Redirect to /login, coming back to the current page afterwards. Use in page handlers. */
export function redirectToLogin(c: Context<AppEnv>): Response {
  const url = new URL(c.req.url);
  return c.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, 303);
}

/**
 * True for same-origin paths that are safe to redirect to after sign-in:
 * they start with one "/", never "//" or "/\", and hold no control characters.
 */
export function isSafeReturnPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 500 &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !/[\u0000-\u001f\u007f\\]/.test(value)
  );
}

export function safeReturnPath(value: unknown, fallback = "/"): string {
  return isSafeReturnPath(value) ? value : fallback;
}
