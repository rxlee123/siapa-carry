type OAuthCredentials = { clientId: string; clientSecret: string };

/**
 * Configuration read from the environment. See `.env.example` for every variable.
 *
 * `loadConfig` throws `ConfigError` for settings that must stop the server:
 * test sign-in in production, or production without a cookie secret.
 */
export type Config = {
  nodeEnv: "development" | "production" | "test";
  isProduction: boolean;
  /** The Instance's own address, without a trailing slash. */
  publicUrl: string;
  /** `publicUrl`'s origin, compared with the browser's Origin header. */
  publicOrigin: string;
  host: string;
  port: number;
  /** SQLite file path, or `:memory:`. */
  databaseUrl: string;
  /** Signs short-lived cookies. Random per process outside production when unset. */
  cookieSecret: string;
  /** A provider is available only when both credentials are set. */
  google?: OAuthCredentials;
  microsoft?: OAuthCredentials;
  /** `DEV_LOGIN=1`: offer "Sign in as test user". Never allowed in production. */
  devLogin: boolean;
  /** `TRUST_PROXY=1`: read the client IP from X-Forwarded-For (behind Caddy or Santai). */
  trustProxy: boolean;
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env): Config {
  const nodeEnv = parseNodeEnv(env.NODE_ENV);
  const isProduction = nodeEnv === "production";

  const publicUrl = (env.PUBLIC_URL || "http://localhost:3000").replace(/\/+$/, "");
  let publicOrigin: string;
  try {
    const url = new URL(publicUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    publicOrigin = url.origin;
  } catch {
    throw new ConfigError(`PUBLIC_URL must be an http or https address, got "${publicUrl}".`);
  }

  const port = Number(env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT must be a whole number from 1 to 65535, got "${env.PORT}".`);
  }

  const devLogin = env.DEV_LOGIN === "1";
  if (devLogin && isProduction) {
    throw new ConfigError("DEV_LOGIN=1 is not allowed when NODE_ENV=production.");
  }

  let cookieSecret = env.COOKIE_SECRET || "";
  if (!cookieSecret) {
    if (isProduction) {
      throw new ConfigError("COOKIE_SECRET is required when NODE_ENV=production (openssl rand -base64 32).");
    }
    cookieSecret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  } else if (cookieSecret.length < 32) {
    throw new ConfigError("COOKIE_SECRET must be at least 32 characters (openssl rand -base64 32).");
  }

  return {
    nodeEnv,
    isProduction,
    publicUrl,
    publicOrigin,
    host: env.HOST || "0.0.0.0",
    port,
    databaseUrl: env.DATABASE_URL || "./data/app.db",
    cookieSecret,
    google: oauthCredentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    microsoft: oauthCredentials(env.MICROSOFT_CLIENT_ID, env.MICROSOFT_CLIENT_SECRET),
    devLogin,
    trustProxy: env.TRUST_PROXY === "1",
  };
}

function oauthCredentials(id: string | undefined, secret: string | undefined): OAuthCredentials | undefined {
  const clientId = id?.trim();
  const clientSecret = secret?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

function parseNodeEnv(value: string | undefined): Config["nodeEnv"] {
  if (value === "production" || value === "test") return value;
  return "development";
}
