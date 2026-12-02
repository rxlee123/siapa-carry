import { afterEach, expect, spyOn, test, vi } from "bun:test";
import type { Database } from "bun:sqlite";
import { ApiError } from "../src/http/errors.ts";
import { translator } from "../src/i18n.ts";
import { instance } from "../src/instance.ts";
import { runRetentionCleanup, startRetentionSchedule } from "../src/retention.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

const t = translator("en");
const forwarded = (ip = "192.0.2.1") => ({ "X-Forwarded-For": ip });
const oauthEnv = {
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret",
  MICROSOFT_CLIENT_ID: "microsoft-client",
  MICROSOFT_CLIENT_SECRET: "microsoft-secret",
  TRUST_PROXY: "1",
};

async function expectRateLimited(response: Response) {
  expect(response.status).toBe(429);
  expectSecurityHeaders(response);
  expect(await response.json()).toEqual({ error: { code: "rate_limited", message: t("error.rate_limited") } });
}

function expectSecurityHeaders(response: Response) {
  const csp = response.headers.get("content-security-policy");
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("style-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain("unsafe-inline");
  if (instance.frameAncestors) expect(csp).toContain(`frame-ancestors ${instance.frameAncestors}`);
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  expect(response.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
  expect(response.headers.get("cache-control")).toBe("no-store");
}
const openApps: TestApp[] = [];

function setup(options?: Parameters<typeof createTestApp>[0]) {
  const testApp = createTestApp(options);
  openApps.push(testApp);
  return testApp;
}

afterEach(() => {
  for (const testApp of openApps.splice(0)) testApp.close();
});

test("the Privacy page explains what the Instance keeps and how to delete it", async () => {
  const { app } = setup();
  const response = await app.request("/privacy");
  expect(response.status).toBe(200);
  const html = await response.text();
  const provider = instance.aiProviderRegion
    ? `${instance.aiProviderName} (${instance.aiProviderRegion})`
    : instance.aiProviderName;
  for (const text of [
    "What we store", "display name", "Groups", "Tasks", "change log", "Evidence links",
    "What we never store", "email address", "in memory", "Lecturer’s identity or IP address",
    "access logs", "Group or Lecturer Links", "Where your data lives", "this Instance’s own server",
    "AI drafting sends your Brief", provider, "How long we keep data", "60 days", "24 hours",
    "Expired sessions", "AI call counters", "2 days", "How to delete your data", "Group Leader",
    "Group page", 'href="/me"', "Former member", "Who to contact", `href="mailto:${instance.contactEmail}"`,
  ]) {
    expect(html).toContain(text);
  }
  expect(html).toMatch(/<footer\b[\s\S]*href="\/privacy"/);
  expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)|\s(?:on[a-z]+|style)\s*=/i);
});

test("the Before you sign in note links to Privacy independently of the footer", async () => {
  const { app } = setup();
  const response = await app.request("/login");
  expect(response.status).toBe(200);
  const html = await response.text();
  const note = html.match(/<section[^>]*aria-labelledby="sign-in-privacy"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  expect(note).toContain("Before you sign in");
  expect(note).toContain('href="/privacy"');
});

function insertGroup(db: Database, id: string, dueDate: string, createdAt: string, sample = false) {
  db.run(
    `INSERT INTO groups (id, title, due_date, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, id, dueDate, Number(sample), createdAt, createdAt],
  );
}

test("retention applies independent UTC cutoffs and removes a Group's history with it", () => {
  const { db } = setup();
  const now = new Date("2026-12-02T10:00:00.000Z");
  const nowIso = now.toISOString();
  insertGroup(db, "old-group", "2026-10-02", nowIso);
  insertGroup(db, "60-day-group", "2026-10-03", nowIso);
  insertGroup(db, "59-day-group", "2026-10-04", "2026-09-01T00:00:00.000Z");
  insertGroup(db, "old-sample", "2026-12-10", "2026-12-01T09:59:59.999Z", true);
  insertGroup(db, "24-hour-sample", "2026-10-02", "2026-12-01T10:00:00.000Z", true);
  insertGroup(db, "23-hour-sample", "2026-12-10", "2026-12-01T11:00:00.000Z", true);

  db.run("INSERT INTO accounts VALUES (1, 'dev', 'alice', 'Alice', ?, ?)", [nowIso, nowIso]);
  const session = db.query("INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, 1, ?, ?)");
  const start = "2026-11-01T10:00:00.000Z";
  session.run("expired", start, "2026-12-02T09:59:59.999Z");
  session.run("expires-now", start, nowIso);
  session.run("valid", start, "2026-12-02T10:00:00.001Z");
  db.run("INSERT INTO members (id, group_id, account_id, role, joined_at) VALUES (1, 'old-group', 1, 'leader', ?)", [nowIso]);
  db.run(`INSERT INTO tasks (id, group_id, position, title, effort, status, holder_member_id, created_at, updated_at)
          VALUES (1, 'old-group', 0, 'Task', 1, 'claimed', 1, ?, ?)`, [nowIso, nowIso]);
  db.run("INSERT INTO events (group_id, member_id, task_id, kind, created_at) VALUES ('old-group', 1, 1, 'task_claimed', ?)", [nowIso]);
  const call = db.query("INSERT INTO ai_calls (id, account_id, group_id, kind, created_at) VALUES (?, 1, ?, 'draft', ?)");
  call.run(1, "59-day-group", "2026-11-30T09:59:59.999Z");
  call.run(2, "old-group", "2026-11-30T10:00:00.000Z");
  call.run(3, "59-day-group", "2026-12-01T10:00:00.000Z");

  expect(runRetentionCleanup(db, now)).toEqual({ groups: 1, sampleGroups: 1, sessions: 2, aiCalls: 1 });
  expect(db.query("SELECT id FROM groups ORDER BY id").values().flat()).toEqual([
    "23-hour-sample", "24-hour-sample", "59-day-group", "60-day-group",
  ]);
  expect(db.query("SELECT token_hash FROM sessions").values().flat()).toEqual(["valid"]);
  expect(db.query("SELECT id, group_id FROM ai_calls ORDER BY id").values()).toEqual([[2, null], [3, "59-day-group"]]);
  for (const table of ["members", "tasks", "events"]) {
    expect(db.query(`SELECT id FROM ${table}`).all()).toEqual([]);
  }
  expect(runRetentionCleanup(db, now)).toEqual({ groups: 0, sampleGroups: 0, sessions: 0, aiCalls: 0 });
});

test("retention runs on startup and hourly until stopped", () => {
  const { db, deps, advanceMs } = setup();
  const hour = 60 * 60_000;
  const now = "2026-12-02T10:00:00.000Z";
  insertGroup(db, "old", "2026-12-10", "2026-12-01T09:00:00.000Z", true);
  insertGroup(db, "nearly-old", "2026-12-10", "2026-12-01T10:01:00.000Z", true);

  vi.useFakeTimers();
  try {
    const schedule = startRetentionSchedule(db, deps.now);
    try {
      const remaining = () => db.query("SELECT id FROM groups ORDER BY id").values().flat();
      expect(remaining()).toEqual(["nearly-old"]);
      advanceMs(hour);
      vi.advanceTimersByTime(hour - 1);
      expect(remaining()).toEqual(["nearly-old"]);
      vi.advanceTimersByTime(1);
      expect(remaining()).toEqual([]);

      insertGroup(db, "after-stop", "2026-12-10", now, true);
      schedule.stop();
      advanceMs(25 * hour);
      vi.advanceTimersByTime(25 * hour);
      expect(remaining()).toEqual(["after-stop"]);
    } finally {
      schedule.stop();
    }
  } finally {
    vi.useRealTimers();
  }
});

test("sign-in starts, callbacks and dev sign-in share 20 requests per minute per IP", async () => {
  const testApp = setup({ env: oauthEnv });
  const routes = ["/auth/google", "/auth/google/callback", "/auth/microsoft", "/auth/microsoft/callback", "/auth/dev"];
  function attempt({ app }: TestApp, path: string, ip?: string) {
    const headers = forwarded(ip);
    return path === "/auth/dev"
      ? app.request(path, { method: "POST", headers, body: new URLSearchParams({ displayName: "Alice" }) })
      : app.request(path, { headers });
  }
  for (let i = 0; i < 20; i++) {
    const route = routes[i % routes.length]!;
    expect((await attempt(testApp, route)).status).toBe(i % 5 === 0 || i % 5 === 2 ? 302 : 303);
  }
  for (const route of routes) await expectRateLimited(await attempt(testApp, route));
  expect((await attempt(testApp, "/auth/google", "192.0.2.2")).status).toBe(302);
  expect((await attempt(setup({ env: oauthEnv }), "/auth/google")).status).toBe(302);
  testApp.advanceMs(60_000);
  expect((await attempt(testApp, "/auth/google/callback")).status).toBe(303);
});

test("Brief uploads are limited at the 11th request of the hour, independently per IP and app", async () => {
  const env = { TRUST_PROXY: "1" };
  const testApp = setup({ env });
  const cookie = await devLogin(testApp);
  const upload = ({ app }: TestApp, session: string, ip?: string) => app.request("/api/briefs/extract", {
    method: "POST",
    headers: { ...forwarded(ip), Cookie: session },
    body: new FormData(),
  });
  for (let i = 0; i < 10; i++) expect((await upload(testApp, cookie)).status).toBe(400);
  await expectRateLimited(await upload(testApp, cookie));
  expect((await upload(testApp, cookie, "192.0.2.2")).status).toBe(400);
  const otherApp = setup({ env });
  expect((await upload(otherApp, await devLogin(otherApp))).status).toBe(400);
  testApp.advanceMs(60 * 60_000);
  expect((await upload(testApp, cookie)).status).toBe(400);
});

test("POST, PATCH, PUT and DELETE share a 120-per-minute API limit, but reads do not", async () => {
  const env = { TRUST_PROXY: "1" };
  const testApp = setup({ env });
  const methods = ["POST", "PATCH", "PUT", "DELETE"];
  const mutate = ({ app }: TestApp, i: number, ip?: string) => app.request(`/api/test-${i}`, {
    method: methods[i % methods.length]!,
    headers: { ...forwarded(ip), "Content-Type": "application/json" },
    body: "{}",
  });
  for (let i = 0; i < 120; i++) expect((await mutate(testApp, i)).status).toBe(404);
  await expectRateLimited(await mutate(testApp, 120));
  expect((await testApp.app.request("/api/missing", { headers: forwarded() })).status).toBe(404);
  expect((await mutate(testApp, 0, "192.0.2.2")).status).toBe(404);
  expect((await mutate(setup({ env }), 0)).status).toBe(404);
  testApp.advanceMs(60_000);
  expect((await mutate(testApp, 0)).status).toBe(404);
});

test("security headers survive successful pages, not found pages, and rejected mutations", async () => {
  const { app, deps } = setup();
  app.get("/test-cache", (c) => c.text("test", 200, { "Cache-Control": "public, max-age=60" }));
  for (const path of ["/privacy", "/style.css", "/test-cache"]) {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expectSecurityHeaders(response);
  }

  const missing = await app.request("/no-such-page");
  expect(missing.status).toBe(404);
  expectSecurityHeaders(missing);
  expect(await missing.text()).toContain(`href="/">${t("common.back_home")}`);

  const mutate = (origin: string, contentType: string) => app.request("/api/me", {
    method: "PATCH",
    headers: { Origin: origin, "Content-Type": contentType },
    body: "{}",
  });
  for (const origin of ["https://elsewhere.example", "null", ""]) {
    const forbidden = await mutate(origin, "application/json");
    expect(forbidden.status).toBe(403);
    expectSecurityHeaders(forbidden);
    expect(await forbidden.json()).toEqual({ error: { code: "bad_origin", message: t("error.bad_origin") } });
  }
  const unsupported = await mutate(deps.config.publicOrigin, "text/plain");
  expect(unsupported.status).toBe(415);
  expectSecurityHeaders(unsupported);
});

test("production 500 pages keep Layout and never expose exception text or a stack", async () => {
  const { app } = setup({ env: { NODE_ENV: "production", DEV_LOGIN: "0", COOKIE_SECRET: "a".repeat(44) } });
  const message = "private diagnostic detail";
  app.get("/test-failure", () => { throw new Error(message); });
  app.get("/test-expected-failure", () => {
    throw new ApiError(500, "custom", "event.task_updated", { member: message, task: message });
  });

  const log = spyOn(console, "log").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const path of ["/test-failure", "/test-expected-failure"]) {
      const response = await app.request(path);
      expect(response.status).toBe(500);
      expectSecurityHeaders(response);
      const html = await response.text();
      expect(html).toContain('<header class="site-header">');
      expect(html).toContain('<footer class="site-footer">');
      expect(html).toContain(`href="/">${t("common.back_home")}`);
      expect(html).toContain(t("error.internal"));
      expect(html).not.toContain(message);
      expect(html).not.toContain(import.meta.path);
      expect(html).not.toMatch(/\bat\s+.*:\d+:\d+\b/);
    }

    const json = await app.request("/test-expected-failure", { headers: { Accept: "application/json" } });
    expect(json.status).toBe(500);
    expectSecurityHeaders(json);
    expect(await json.json()).toEqual({ error: { code: "internal", message: t("error.internal") } });
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});

test("request and error logs omit Brief text, Group IDs, tokens and Evidence URLs", async () => {
  const testApp = setup({ env: { NODE_ENV: "development", ...oauthEnv } });
  const { app, db } = testApp;
  const brief = "Private assignment Brief";
  const evidenceUrl = "https://evidence.example/private-document";
  const signInCode = "secret-sign-in-code";
  const secrets = [brief, signInCode, evidenceUrl];
  const log = spyOn(console, "log").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    const cookie = await devLogin(testApp);
    const sessionToken = cookie.split("=")[1]!;
    const send = (path: string, body: object) => app.request(path, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const created = await send("/api/groups", { title: "Group assignment", dueDate: "2026-12-10", brief });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };
    const added = await send(`/api/groups/${id}/tasks`, { title: "Make a sketch", effort: 1 });
    expect(added.status).toBe(201);
    const task = await added.json() as { id: number };
    expect((await send(`/api/tasks/${task.id}/claim`, {})).status).toBe(200);
    expect((await send(`/api/tasks/${task.id}/finish`, { evidenceUrl })).status).toBe(200);
    expect((await app.request(`/g/${id}`, { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await app.request(`/auth/google/callback?code=${signInCode}`)).status).toBe(303);

    const enabled = await send(`/api/groups/${id}/lecturer-link`, { on: true });
    expect(enabled.status).toBe(200);
    const { url } = await enabled.json() as { url: string };
    const path = new URL(url).pathname;
    secrets.push(id, sessionToken, path.slice(3));
    expect((await app.request(path)).status).toBe(200);
    // Fail inside the real Lecturer route with private data in the exception.
    db.exec(`CREATE TEMP TRIGGER fail_lecturer_open BEFORE UPDATE OF lecturer_last_opened_at ON groups
             BEGIN SELECT RAISE(ABORT, '${secrets.join(" | ")}'); END`);
    expect((await app.request(path)).status).toBe(500);
    const logged = [...log.mock.calls, ...error.mock.calls].flat().map(String).join("\n");
    expect(logged).toContain("POST /api/groups/:id/tasks 201");
    expect(logged).toContain("GET /g/:id 200");
    expect(logged).toContain("GET /l/:token 200");
    expect(logged).toContain("[error] GET /l/:token:");
    for (const secret of secrets) expect(logged).not.toContain(secret);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
});
