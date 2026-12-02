import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { AiError, createAiClient, draftedTasksSchema } from "../src/ai/index.ts";
import { ConfigError, loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/db/index.ts";
import { safePath } from "../src/http/errors.ts";
import { loadMessages, pickLocale, translator } from "../src/i18n.ts";
import { instance } from "../src/instance.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let current: TestApp | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

function setup(options?: Parameters<typeof createTestApp>[0]): TestApp {
  current = createTestApp(options);
  return current;
}

describe("scaffold smoke tests", () => {
  test("GET / returns 200 with instance name and security headers", async () => {
    const { app } = setup();
    const res = await app.request("/");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");

    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const html = await res.text();
    expect(html).toContain(instance.name);
    expect(html).toContain('href="/style.css"');
    expect(html).toContain('src="/app.js"');
    expect(html).toContain("data-theme-toggle");

    const dark = await app.request("/", { headers: { Cookie: "theme=dark" } });
    expect(dark.status).toBe(200);
    expect(await dark.text()).toContain('<html data-theme="dark" lang="en">');

    const compact = await app.request("/", { headers: { Cookie: "hide_tutorial=1" } });
    expect(compact.status).toBe(200);
    const compactHtml = await compact.text();
    expect(compactHtml).toContain('<html data-hide-tutorial="1" lang="en">');
    expect(compactHtml).toContain("data-tutorial-toggle");
  });

  test("GET /healthz runs SELECT 1 and returns { ok: true }", async () => {
    const { app } = setup();
    const res = await app.request("/healthz");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  test("static assets /style.css, /app.js and /icon.svg are served", async () => {
    const { app } = setup();

    const css = await app.request("/style.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");

    const js = await app.request("/app.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");

    const icon = await app.request("/icon.svg");
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toContain("image/svg+xml");

    const font = await app.request("/fonts/plus-jakarta-sans-latin.woff2");
    expect(font.status).toBe(200);
  });
});

describe("configuration guards", () => {
  test("refuses DEV_LOGIN=1 in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DEV_LOGIN: "1",
        COOKIE_SECRET: "a".repeat(44),
      }),
    ).toThrow(ConfigError);
  });

  test("refuses missing COOKIE_SECRET in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
      }),
    ).toThrow(ConfigError);
  });

  test("defaults HOST to 0.0.0.0, PORT to 3000, DATABASE_URL to ./data/app.db", () => {
    const cfg = loadConfig({});
    expect(cfg.host).toBe("0.0.0.0");
    expect(cfg.port).toBe(3000);
    expect(cfg.databaseUrl).toBe("./data/app.db");
    expect(cfg.publicUrl).toBe("http://localhost:3000");
  });
});

describe("database setup and migrations", () => {
  test("creates every spec table and enforces foreign keys", () => {
    const { db } = setup();
    const tables = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);

    expect(tables).toContain("accounts");
    expect(tables).toContain("sessions");
    expect(tables).toContain("groups");
    expect(tables).toContain("members");
    expect(tables).toContain("tasks");
    expect(tables).toContain("events");
    expect(tables).toContain("ai_calls");
    expect(tables).toContain("schema_migrations");

    const fk = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get();
    expect(fk?.foreign_keys).toBe(1);
  });

  test("creates parent directory and enables WAL mode for file databases", () => {
    const dir = mkdtempSync(join(tmpdir(), "siapa-carry-test-"));
    try {
      const dbPath = join(dir, "nested", "app.db");
      const db = openDatabase(dbPath);
      try {
        const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get();
        expect(mode?.journal_mode.toLowerCase()).toBe("wal");
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("i18n", () => {
  test("loads locales/en.json and translates both locales", () => {
    const msgs = loadMessages();
    const tEn = translator("en", msgs);
    const tMs = translator("ms", msgs);

    expect(tEn("app.tagline")).toBe("Split a group assignment fairly, and show who did what.");
    expect(tMs("app.tagline")).toBe("Bahagi tugasan kumpulan dengan adil, dan tunjukkan siapa buat apa.");
    // A key missing from ms still falls back to en.
    const partial = { en: msgs.en, ms: { app_tagline: msgs.ms["app.tagline"] } as Record<string, string> };
    expect(translator("ms", partial as unknown as typeof msgs)("nav.sign_in")).toBe(tEn("nav.sign_in"));
    expect(tEn("error.invalid_field", { field: "title" })).toBe('Check the "title" field and try again.');
  });

  test("picks locale from lang cookie first, then Accept-Language", () => {
    expect(pickLocale("ms", "en-US,en;q=0.9")).toBe("ms");
    expect(pickLocale("en", "ms-MY,ms;q=0.9")).toBe("en");
    expect(pickLocale(undefined, "ms-MY,ms;q=0.9,en;q=0.8")).toBe("ms");
    expect(pickLocale(undefined, "en-GB,en;q=0.9")).toBe("en");
    expect(pickLocale(undefined, undefined)).toBe("en");
  });
});

describe("middleware: security, errors and safe logging", () => {
  test("blocks mutating requests with a foreign Origin header", async () => {
    const { app } = setup();
    const res = await app.request("/api/anything", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: "{}",
    });

    expect(res.status).toBe(403);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await res.json()).toEqual({
      error: {
        code: "bad_origin",
        message: "This request came from another site, so it was blocked.",
      },
    });
  });

  test("blocks mutating /api requests without JSON or multipart Content-Type", async () => {
    const { app } = setup();
    const res = await app.request("/api/anything", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "a=1",
    });

    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({
      error: {
        code: "bad_content_type",
        message: "This request was sent in a format the app doesn't accept.",
      },
    });
  });

  test("returns JSON error for unknown /api paths and HTML for unknown pages", async () => {
    const { app } = setup();

    const apiRes = await app.request("/api/does-not-exist");
    expect(apiRes.status).toBe(404);
    expect(apiRes.headers.get("content-type")).toContain("application/json");
    expect(await apiRes.json()).toEqual({
      error: {
        code: "not_found",
        message: "We couldn't find that page.",
      },
    });

    const pageRes = await app.request("/does-not-exist");
    expect(pageRes.status).toBe(404);
    expect(pageRes.headers.get("content-type")).toContain("text/html");
    expect(pageRes.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  test("safePath logs route patterns and never leaks Group IDs or tokens", async () => {
    const seen: string[] = [];
    const probe = new Hono();
    probe.use("*", async (c, next) => {
      await next();
      seen.push(safePath(c));
    });
    probe.get("/g/:id", (c) => c.text("ok"));
    probe.get("/l/:token", (c) => c.text("ok"));

    await probe.request("/g/SecretGroupId1234567890");
    await probe.request("/l/SecretLecturerToken9876");
    await probe.request("/unknown/SecretPath9999");

    expect(seen).toEqual(["/g/:id", "/l/:token", "(unmatched)"]);
    expect(seen.join(" ")).not.toContain("Secret");
  });
});

describe("AI client contract", () => {
  test("AI_FAKE=1 returns 8 validated Tasks", async () => {
    const ai = createAiClient({ AI_FAKE: "1" });
    expect(ai.available).toBe(true);

    const tasks = await ai.draftTasks({
      brief: "Write a group report.",
      dueDate: "2026-12-10",
      memberCount: 4,
      locale: "en",
    });

    expect(tasks).toHaveLength(8);
    expect(draftedTasksSchema.safeParse(tasks).success).toBe(true);
  });

  test("returns unavailable client when no provider is configured", async () => {
    const ai = createAiClient({});
    expect(ai.available).toBe(false);

    await expect(
      ai.draftTasks({
        brief: "Write a group report.",
        dueDate: "2026-12-10",
        memberCount: 4,
        locale: "en",
      }),
    ).rejects.toThrow(AiError);
  });
});
