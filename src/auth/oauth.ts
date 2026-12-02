import { decodeIdToken, generateCodeVerifier, generateState, Google, MicrosoftEntraId } from "arctic";
import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { AppEnv } from "../types.ts";
import { isSafeReturnPath, isSecure } from "./session.ts";

export const OAUTH_PROVIDERS = ["google", "microsoft"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
const STATE_MAX_AGE = 10 * 60;

const attemptSchema = z.object({
  provider: z.enum(OAUTH_PROVIDERS),
  state: z.string(),
  codeVerifier: z.string(),
  expiresAt: z.number(),
  next: z.string().refine(isSafeReturnPath).optional(),
});

export function oauthClient(config: Config, provider: OAuthProvider) {
  const credentials = config[provider];
  if (!credentials) return null;
  const { clientId, clientSecret } = credentials;
  const redirectUri = config.publicUrl + "/auth/" + provider + "/callback";
  const client = provider === "google"
    ? new Google(clientId, clientSecret, redirectUri)
    : new MicrosoftEntraId("common", clientId, clientSecret, redirectUri);
  return { clientId, client };
}

function stateCookie(c: Context<AppEnv>, provider: OAuthProvider) {
  const secure = isSecure(c.get("deps"));
  return {
    name: (secure ? "__Host-" : "") + "sc_oauth_" + provider,
    options: { path: "/", httpOnly: true, sameSite: "Lax" as const, secure },
  };
}

export async function startOAuthAttempt(c: Context<AppEnv>, provider: OAuthProvider, next: unknown) {
  const { config, now } = c.get("deps");
  const attempt = {
    provider,
    state: generateState(),
    codeVerifier: generateCodeVerifier(),
    expiresAt: now().getTime() + STATE_MAX_AGE * 1000,
    next: isSafeReturnPath(next) ? next : undefined,
  };
  const { name, options } = stateCookie(c, provider);
  const value = Buffer.from(JSON.stringify(attempt)).toString("base64url");
  // Hono signs cookies with Web Crypto (HMAC-SHA256).
  await setSignedCookie(c, name, value, config.cookieSecret, { ...options, maxAge: STATE_MAX_AGE });
  return attempt;
}

export async function takeOAuthAttempt(c: Context<AppEnv>, provider: OAuthProvider) {
  const { config, now } = c.get("deps");
  const { name, options } = stateCookie(c, provider);
  deleteCookie(c, name, options);
  const value = await getSignedCookie(c, config.cookieSecret, name);
  if (!value) return null;

  try {
    const attempt = attemptSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    if (attempt.provider !== provider || attempt.expiresAt <= now().getTime()) return null;
    return attempt.state === c.req.query("state") ? attempt : null;
  } catch {
    return null;
  }
}

export function readIdToken(idToken: string, clientId: string, now: Date) {
  // The ID token comes directly from the provider's HTTPS token endpoint.
  // OpenID Connect Core §3.1.3.7 allows using that TLS validation for this flow.
  const { aud, exp, sub, given_name, name } = decodeIdToken(idToken) as Record<string, unknown>;
  const matchesAudience = aud === clientId || (
    Array.isArray(aud) && aud.every((entry) => typeof entry === "string") && aud.includes(clientId)
  );
  if (!matchesAudience || typeof exp !== "number" || !Number.isFinite(exp) || exp <= now.getTime() / 1000) {
    return null;
  }
  if (typeof sub !== "string" || sub.trim() === "") return null;
  return { sub, given_name, name };
}
