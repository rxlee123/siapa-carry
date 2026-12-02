import type { Database } from "bun:sqlite";
import type { Hono } from "hono";
import { createAiClient, type AiClient } from "../src/ai/index.ts";
import { createApp } from "../src/app.ts";
import { sessionCookieName } from "../src/auth/session.ts";
import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/db/index.ts";
import type { AppEnv, Deps } from "../src/types.ts";

export type TestAppOptions = {
  env?: Record<string, string | undefined>;
  ai?: AiClient;
  now?: Date;
};

export type TestApp = {
  app: Hono<AppEnv>;
  deps: Deps;
  db: Database;
  setNow: (date: Date) => void;
  advanceMs: (ms: number) => void;
  close: () => void;
};

/** Creates an in-memory app with `AI_FAKE=1` and `DEV_LOGIN=1` for tests. */
export function createTestApp(options: TestAppOptions = {}): TestApp {
  const env: Record<string, string | undefined> = {
    NODE_ENV: "test",
    PUBLIC_URL: "http://localhost:3000",
    DATABASE_URL: ":memory:",
    AI_FAKE: "1",
    DEV_LOGIN: "1",
    ...options.env,
  };

  const config = loadConfig(env);
  const db = openDatabase(config.databaseUrl);
  const ai = options.ai ?? createAiClient(env);
  let currentTime = options.now ?? new Date("2026-12-02T10:00:00.000Z");

  const deps: Deps = {
    config,
    db,
    ai,
    now: () => new Date(currentTime.getTime()),
  };

  const app = createApp(deps);

  return {
    app,
    deps,
    db,
    setNow: (date: Date) => {
      currentTime = new Date(date.getTime());
    },
    advanceMs: (ms: number) => {
      currentTime = new Date(currentTime.getTime() + ms);
    },
    close: () => {
      db.close();
    },
  };
}

/** Signs in with a test display name and returns the value for a Cookie request header. */
export async function devLogin(testApp: TestApp, displayName = "Test Member"): Promise<string> {
  const { app, deps } = testApp;
  const res = await app.request("/auth/dev", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: deps.config.publicOrigin },
    body: JSON.stringify({ displayName }),
  });
  const prefix = sessionCookieName(deps) + "=";
  const cookie = res.headers.getSetCookie().find((value) => value.startsWith(prefix));
  if (res.status !== 303 || !cookie) throw new Error("Dev sign-in failed with status " + res.status);
  return cookie.split(";", 1)[0]!;
}
