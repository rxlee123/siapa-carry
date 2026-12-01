import type { Database } from "bun:sqlite";
import type { AiClient } from "./ai/index.ts";
import type { Account } from "./auth/accounts.ts";
import type { Config } from "./config.ts";

export type Locale = "en" | "ms";

/** Translates a key from `locales/<locale>.json`, filling `{placeholders}` from `vars`. */
export type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Everything a route needs. Created once in `src/server.ts`, or per test in `test/helpers.ts`. */
export type Deps = {
  config: Config;
  db: Database;
  ai: AiClient;
  /** The current time. Tests replace it to check expiry, caps and retention. */
  now: () => Date;
};

/** Hono environment for every route and middleware: `new Hono<AppEnv>()`. */
export type AppEnv = {
  Variables: {
    deps: Deps;
    locale: Locale;
    t: Translate;
    /** The signed-in account, or null. Set by `sessionMiddleware`. */
    account: Account | null;
  };
};
