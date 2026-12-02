import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { SESSION_DAYS, sessionCookieName } from "../src/auth/session.ts";
import { sha256Hex } from "../src/ids.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

const GOOGLE_ID = "google-client";
const MICROSOFT_ID = "microsoft-client";
const oauthEnv = {
  GOOGLE_CLIENT_ID: GOOGLE_ID,
  GOOGLE_CLIENT_SECRET: "google-test-secret",
  MICROSOFT_CLIENT_ID: MICROSOFT_ID,
  MICROSOFT_CLIENT_SECRET: "microsoft-test-secret",
};
const jsonHeaders = { "Content-Type": "application/json", Accept: "application/json" };
let current: TestApp | undefined;
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;

afterEach(() => {
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
  current?.close();
  current = undefined;
});

function setup(env?: Record<string, string | undefined>) {
  current = createTestApp({ env });
  return current;
}

function devRequest({ app }: TestApp, body: Record<string, unknown>) {
  return app.request("/auth/dev", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
}

function renameRequest({ app }: TestApp, cookie: string, displayName: unknown) {
  return app.request("/api/me", {
    method: "PATCH",
    headers: { ...jsonHeaders, Cookie: cookie },
    body: JSON.stringify({ displayName }),
  });
}

async function errorCode(res: Response) {
  const data = (await res.json()) as { error: { code: string } };
  return data.error.code;
}

function expectCleared(res: Response, name: string) {
  const cookie = res.headers.getSetCookie().find((value) => value.startsWith(name + "=;"));
  expect(cookie).toContain("Max-Age=0");
}

function expectStrictCspMarkup(html: string) {
  expect(html).toContain('<script src="/app.js"');
  expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)|\s(?:on[a-z]+|style)\s*=/i);
}

describe("dev sign-in and sessions", () => {
  test("signs in from a form, normalizes the name, and reuses the same dev account from JSON", async () => {
    const testApp = setup({ PUBLIC_URL: "https://carry.example" });
    const { app, db, deps } = testApp;
    const form = await app.request("/auth/dev", {
      method: "POST",
      headers: { Origin: deps.config.publicOrigin },
      body: new URLSearchParams({ displayName: "  Nur  Aisyah  ", next: "/me" }),
    });
    expect(form.status).toBe(303);
    expect(form.headers.get("location")).toBe("/me");
    const cookieHeader = form.headers.getSetCookie()[0]!;
    expect(cookieHeader).toStartWith("__Host-sc_session=");
    expect(cookieHeader).toContain("Secure");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Lax");
    const cookie = cookieHeader.split(";", 1)[0]!;
    const token = cookie.split("=")[1]!;
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(db.query("SELECT token_hash FROM sessions").get()).toEqual({ token_hash: sha256Hex(token) });

    const me = await app.request("/me", { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    const html = await me.text();
    expect(html).toContain('value="Nur Aisyah"');
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain("Sign out");
    expect(html).toContain("Delete your account?");
    expectStrictCspMarkup(html);

    await devLogin(testApp, "Nur Aisyah");
    expect(db.query("SELECT provider, subject, display_name FROM accounts").all()).toEqual([
      { provider: "dev", subject: "Nur Aisyah", display_name: "Nur Aisyah" },
    ]);
  });

  test("rejects an invalid dev display name without creating an account or session", async () => {
    const testApp = setup();
    for (const displayName of ["  ", "x".repeat(41), "A\tB", "A\u0000B", "aina@example.test", 42, undefined]) {
      const res = await devRequest(testApp, { displayName });
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe("invalid_display_name");
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(testApp.db.query("SELECT id FROM accounts").all()).toEqual([]);
    expect(testApp.db.query("SELECT token_hash FROM sessions").all()).toEqual([]);
  });

  test("the browser can request JSON from dev sign-in and return to the requested page", async () => {
    const { app, deps } = setup();
    const res = await app.request("/auth/dev", {
      method: "POST",
      headers: { ...jsonHeaders, Origin: deps.config.publicOrigin },
      body: JSON.stringify({ displayName: "Aina", next: "/new", redirect: false }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ next: "/new" });
    expect(res.headers.getSetCookie()).toHaveLength(1);
  });

  test("returns 404 and hides the form when DEV_LOGIN is unset", async () => {
    const testApp = setup({ DEV_LOGIN: undefined });
    const res = await devRequest(testApp, { displayName: "Aina" });
    expect(res.status).toBe(404);
    expect(await (await testApp.app.request("/login")).text()).not.toContain("/auth/dev");
  });

  test("uses only safe return paths", async () => {
    const testApp = setup();
    for (const next of ["//evil.com", "https://evil.com", "/\\evil.com", "/\tevil.com", undefined, "/g/abc"]) {
      const res = await devRequest(testApp, { displayName: "Aina", next });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(next === "/g/abc" ? next : "/");
    }
  });

  test("expires a session after 30 days and redirects back to sign-in", async () => {
    const testApp = setup();
    const cookie = await devLogin(testApp);
    const { app, db, advanceMs } = testApp;
    const headers = { Cookie: cookie };
    advanceMs(SESSION_DAYS * 24 * 60 * 60_000 - 1);
    expect((await app.request("/me", { headers })).status).toBe(200);
    advanceMs(1);
    const expired = await app.request("/me", { headers });
    expect(expired.status).toBe(303);
    expect(expired.headers.get("location")).toBe("/login?next=%2Fme");
    expect(db.query("SELECT token_hash FROM sessions").all()).toEqual([]);
  });

  test("signs out the current session and supports HTML and JSON responses", async () => {
    const testApp = setup();
    const { app, db, deps } = testApp;
    const cookie = await devLogin(testApp);
    const otherCookie = await devLogin(testApp);
    const res = await app.request("/auth/logout", { method: "POST", headers: { Cookie: cookie } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expectCleared(res, sessionCookieName(deps));
    expect((await app.request("/me", { headers: { Cookie: cookie } })).status).toBe(303);
    expect((await app.request("/me", { headers: { Cookie: otherCookie } })).status).toBe(200);

    const json = await app.request("/auth/logout", {
      method: "POST",
      headers: { Cookie: otherCookie, Accept: "application/json" },
    });
    expect(json.status).toBe(200);
    expect(await json.json()).toEqual({ ok: true });
    expectCleared(json, sessionCookieName(deps));
    expect(db.query("SELECT token_hash FROM sessions").all()).toEqual([]);
  });
});

describe("account management", () => {
  test("requires sign-in for the page and API", async () => {
    const testApp = setup();
    const me = await testApp.app.request("/me?from=menu");
    expect(me.status).toBe(303);
    expect(me.headers.get("location")).toBe("/login?next=%2Fme%3Ffrom%3Dmenu");
    for (const res of [await renameRequest(testApp, "", "Aina"), await testApp.app.request("/api/me", { method: "DELETE" })]) {
      expect(res.status).toBe(401);
      expect(await errorCode(res)).toBe("sign_in_required");
    }
  });

  test("validates name length, type, and control characters, and persists a normalized rename", async () => {
    const testApp = setup();
    const { app } = testApp;
    const cookie = await devLogin(testApp, "Aina");
    for (const displayName of ["  ", "x".repeat(41), "A\nB", "A\u202eB", "\tA", "Aina a@example.test", null, 42, undefined]) {
      const res = await renameRequest(testApp, cookie, displayName);
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe("invalid_display_name");
    }
    const malformed = await app.request("/api/me", {
      method: "PATCH", headers: { ...jsonHeaders, Cookie: cookie }, body: "{",
    });
    expect(malformed.status).toBe(400);
    expect(await errorCode(malformed)).toBe("bad_request");

    const maxLength = await renameRequest(testApp, cookie, "😀".repeat(40));
    expect(maxLength.status).toBe(200);
    const res = await renameRequest(testApp, cookie, "  Ame\u0301lie  Tan  ");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ account: { displayName: "Amélie Tan", provider: "dev" } });
    const me = await app.request("/me", { headers: { Cookie: cookie } });
    expect(await me.text()).toContain('value="Amélie Tan"');
  });

  test("deleting the account removes all its sessions and retains its Group Member row", async () => {
    const testApp = setup();
    const { app, db, deps } = testApp;
    const cookie = await devLogin(testApp, "Aina");
    const otherCookie = await devLogin(testApp, "Aina");
    const account = db.query<{ id: number }, []>("SELECT id FROM accounts").get()!;
    const now = deps.now().toISOString();
    db.query("INSERT INTO groups (id, title, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("abc", "Group assignment", "2026-12-12", now, now);
    db.query("INSERT INTO members (id, group_id, account_id, role, joined_at) VALUES (?, ?, ?, ?, ?)")
      .run(10, "abc", account.id, "leader", now);

    const res = await app.request("/api/me", { method: "DELETE", headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expectCleared(res, sessionCookieName(deps));
    expect(db.query("SELECT id FROM accounts").all()).toEqual([]);
    expect(db.query("SELECT token_hash FROM sessions").all()).toEqual([]);
    expect(db.query("SELECT id FROM groups").all()).toEqual([{ id: "abc" }]);
    expect(db.query("SELECT id, group_id, account_id, sample_name FROM members").all()).toEqual([
      { id: 10, group_id: "abc", account_id: null, sample_name: null },
    ]);
    for (const formerCookie of [cookie, otherCookie]) {
      expect((await app.request("/me", { headers: { Cookie: formerCookie } })).status).toBe(303);
    }
  });

  test("checks Origin before logout or renaming", async () => {
    const testApp = setup();
    const { app, deps } = testApp;
    const cookie = await devLogin(testApp, "Aina");
    const foreign = { ...jsonHeaders, Cookie: cookie, Origin: "https://evil.example" };
    const logout = await app.request("/auth/logout", { method: "POST", headers: foreign });
    const rename = await app.request("/api/me", {
      method: "PATCH", headers: foreign, body: JSON.stringify({ displayName: "Different name" }),
    });
    for (const res of [logout, rename]) {
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe("bad_origin");
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    const me = await app.request("/me", { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    expect(await me.text()).toContain('value="Aina"');

    const sameOrigin = { ...foreign, Origin: deps.config.publicOrigin };
    const allowedRename = await app.request("/api/me", {
      method: "PATCH", headers: sameOrigin, body: JSON.stringify({ displayName: "New name" }),
    });
    expect(allowedRename.status).toBe(200);
    const allowedLogout = await app.request("/auth/logout", { method: "POST", headers: sameOrigin });
    expect(allowedLogout.status).toBe(200);
    expectCleared(allowedLogout, sessionCookieName(deps));
  });
});

async function startOAuth({ app }: TestApp, provider = "google", next = "/g/abc") {
  const query = new URLSearchParams({ next });
  const res = await app.request("/auth/" + provider + "?" + query);
  expect(res.status).toBe(302);
  const url = new URL(res.headers.get("location")!);
  const state = url.searchParams.get("state")!;
  const setCookie = res.headers.getSetCookie()[0]!;
  const cookie = setCookie.split(";", 1)[0]!;
  expect(state).toBeTruthy();
  return { state, url, setCookie, cookie };
}

function completeOAuth(
  { app }: TestApp,
  provider: string,
  { state, cookie }: { state: string; cookie: string },
  params: Record<string, string> = { code: "provider-code" },
) {
  const query = new URLSearchParams({ state, ...params });
  return app.request("/auth/" + provider + "/callback?" + query, { headers: { Cookie: cookie } });
}

function mockTokenEndpoint(response: () => Response) {
  const fetchMock = Object.assign(async () => response(), { preconnect: fetch.preconnect });
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(fetchMock);
  return fetchSpy;
}

function tokenResponse(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return Response.json({ id_token: "stub." + payload + ".stub" });
}

function expectFailedSignIn(res: Response, next?: string) {
  expect(res.status).toBe(303);
  const query = new URLSearchParams({ error: "sign_in_failed" });
  if (next) query.set("next", next);
  expect(res.headers.get("location")).toBe("/login?" + query);
  expect(res.headers.getSetCookie().some((value) => /sc_session=/.test(value))).toBe(false);
}

describe("provider sign-in", () => {
  test("renders privacy information and shows only providers with both credentials", async () => {
    const testApp = setup({ GOOGLE_CLIENT_ID: GOOGLE_ID, MICROSOFT_CLIENT_SECRET: "secret only" });
    const { app } = testApp;
    const html = await (await app.request("/login")).text();
    expect(html).toContain("Before you sign in");
    expect(html).toContain("We never request your email address.");
    expect(html).toContain("Sign in as test user");
    expect(html).not.toContain("Sign in with Google");
    expect(html).not.toContain("Sign in with Microsoft");
    expect((await app.request("/auth/google")).status).toBe(404);
    expect((await app.request("/auth/microsoft/callback")).status).toBe(404);
    expectStrictCspMarkup(html);

    const configured = createTestApp({ env: oauthEnv });
    try {
      const html = await (await configured.app.request("/login?next=%2Fg%2Fabc")).text();
      expect(html).toContain('href="/auth/google?next=%2Fg%2Fabc"');
      expect(html).toContain('href="/auth/microsoft?next=%2Fg%2Fabc"');
      expect(html).toContain('name="next" value="/g/abc"');
      const unsafe = await (await configured.app.request("/login?next=%2F%2Fevil.com")).text();
      expect(unsafe).not.toContain("evil.com");
    } finally {
      configured.close();
    }
  });

  test("uses PKCE and only openid/profile for both providers, then keys accounts by provider and sub", async () => {
    const testApp = setup({ ...oauthEnv, PUBLIC_URL: "https://carry.example/" });
    const { app, db, deps } = testApp;
    const exp = deps.now().getTime() / 1000 + 3600;
    let claims: Record<string, unknown> = {};
    const tokenFetch = mockTokenEndpoint(() => tokenResponse(claims));

    for (const [provider, clientId, authorizationEndpoint, tokenEndpoint, name] of [
      ["google", GOOGLE_ID, "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token", "Aina"],
      ["microsoft", MICROSOFT_ID, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        "https://login.microsoftonline.com/common/oauth2/v2.0/token", "Mei"],
    ] as const) {
      const flow = await startOAuth(testApp, provider, "/g/abc?view=tasks");
      const { url, setCookie } = flow;
      const redirectUri = "https://carry.example/auth/" + provider + "/callback";
      expect(url.origin + url.pathname).toBe(authorizationEndpoint);
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("scope")).toBe("openid profile");
      expect(url.searchParams.get("client_id")).toBe(clientId);
      expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(setCookie).toStartWith("__Host-sc_oauth_" + provider + "=");
      for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=600"]) {
        expect(setCookie).toContain(attribute);
      }

      claims = provider === "google"
        ? { aud: clientId, exp, sub: "same-sub", given_name: " Aina Nur ", name: "Another Name" }
        : { aud: ["another-audience", clientId], exp, sub: "same-sub", name: " Mei Tan " };
      claims.email = "ignored@example.test";
      const callback = await completeOAuth(testApp, provider, flow);
      expect(callback.status).toBe(303);
      expect(callback.headers.get("location")).toBe("/g/abc?view=tasks");
      expectCleared(callback, "__Host-sc_oauth_" + provider);
      const session = callback.headers.getSetCookie().find((value) => value.startsWith("__Host-sc_session="));
      expect(session).toBeDefined();
      const me = await app.request("/me", { headers: { Cookie: session!.split(";", 1)[0]! } });
      expect(await me.text()).toContain('value="' + name + '"');

      const request = tokenFetch.mock.calls.at(-1)?.[0];
      expect(request).toBeInstanceOf(Request);
      if (!(request instanceof Request)) throw new Error("Missing token request");
      expect(request.url).toBe(tokenEndpoint);
      const body = new URLSearchParams(await request.text());
      expect(body.get("grant_type")).toBe("authorization_code");
      expect(body.get("code")).toBe("provider-code");
      expect(body.get("redirect_uri")).toBe(redirectUri);
      const verifier = body.get("code_verifier");
      expect(verifier).toBeTruthy();
      const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier!));
      expect(url.searchParams.get("code_challenge")).toBe(Buffer.from(challenge).toString("base64url"));
    }

    // Another sign-in keeps the display name chosen when the account was created.
    const again = await startOAuth(testApp, "google", "//evil.com");
    claims = { aud: GOOGLE_ID, exp, sub: "same-sub", name: "Changed Profile" };
    const callback = await completeOAuth(testApp, "google", again);
    expect(callback.headers.get("location") ?? "").toBe("/");
    expect(db.query("SELECT provider, subject, display_name FROM accounts ORDER BY id").all()).toEqual([
      { provider: "google", subject: "same-sub", display_name: "Aina" },
      { provider: "microsoft", subject: "same-sub", display_name: "Mei" },
    ]);
  });

  test("uses the translated Student fallback and ignores email-like names from the provider", async () => {
    const testApp = setup(oauthEnv);
    const { db, deps } = testApp;
    mockTokenEndpoint(() => tokenResponse({
      aud: GOOGLE_ID, exp: deps.now().getTime() / 1000 + 60, sub: "student-sub",
      name: "ignored@example.test", email: "also-ignored@example.test",
    }));
    const flow = await startOAuth(testApp);
    const callback = await completeOAuth(testApp, "google", flow);
    expect(callback.headers.get("location")).toBe("/g/abc");
    expect(db.query("SELECT subject, display_name FROM accounts").all()).toEqual([
      { subject: "student-sub", display_name: "Student" },
    ]);
  });

  test("redirects provider errors to a translated login banner without exposing provider text", async () => {
    const testApp = setup(oauthEnv);
    const tokenFetch = mockTokenEndpoint(() => Response.json({}));
    const callbacks: Record<string, string>[] = [
      { error: "access_denied", error_description: "private@example.test" },
      { error: "consent_required" },
      { code: "unexpected-code", error_description: "AADSTS65001: private@example.test" },
    ];
    for (const params of callbacks) {
      const flow = await startOAuth(testApp, "microsoft");
      const res = await completeOAuth(testApp, "microsoft", flow, params);
      expectFailedSignIn(res, "/g/abc");
      expectCleared(res, "sc_oauth_microsoft");
      const login = await testApp.app.request(res.headers.get("location")!, { headers: { Cookie: "lang=ms" } });
      const html = await login.text();
      expect(html).toContain('role="alert"');
      expect(html).toContain("Universiti anda mungkin menyekat Product ini");
      expect(html).toContain("butang log masuk yang lain atau gunakan akaun peribadi");
      expect(html).not.toContain("private@example.test");
      expect(html).not.toContain("AADSTS65001");
    }
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  test("rejects missing, mismatched, tampered, wrong-provider, and expired OAuth state", async () => {
    const testApp = setup(oauthEnv);
    const tokenFetch = mockTokenEndpoint(() => Response.json({}));
    const flow = await startOAuth(testApp);
    expect(flow.setCookie).not.toContain("Secure");
    const signatureStart = flow.cookie.lastIndexOf(".") + 1;
    const tampered = flow.cookie.slice(0, signatureStart) + (flow.cookie[signatureStart] === "a" ? "b" : "a")
      + flow.cookie.slice(signatureStart + 1);
    const attempts = [
      { provider: "google", cookie: "", state: flow.state },
      { provider: "google", cookie: flow.cookie, state: "different" },
      { provider: "google", cookie: tampered, state: flow.state },
      { provider: "microsoft", cookie: flow.cookie.replace("google", "microsoft"), state: flow.state },
    ];
    for (const attempt of attempts) {
      const res = await completeOAuth(testApp, attempt.provider, attempt);
      expectFailedSignIn(res);
      expectCleared(res, "sc_oauth_" + attempt.provider);
    }
    testApp.advanceMs(10 * 60_000);
    expectFailedSignIn(await completeOAuth(testApp, "google", flow));
    expect(tokenFetch).not.toHaveBeenCalled();
  });

  test("rejects token exchange failures and ID tokens with invalid aud, exp, or sub", async () => {
    const testApp = setup(oauthEnv);
    const { db, deps } = testApp;
    const now = deps.now().getTime() / 1000;
    const valid = { aud: GOOGLE_ID, sub: "subject" };
    let reply = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    mockTokenEndpoint(() => reply());
    expectFailedSignIn(await completeOAuth(testApp, "google", await startOAuth(testApp)), "/g/abc");

    for (const invalid of [
      { aud: undefined }, { aud: "different-client" }, { aud: ["different-client"] }, { aud: [GOOGLE_ID, 42] },
      { exp: undefined }, { exp: now }, { exp: now - 1 }, { exp: String(now + 60) },
      { sub: undefined }, { sub: "" }, { sub: "  " }, { sub: 42 },
    ]) {
      testApp.advanceMs(60_000);
      reply = () => tokenResponse({ ...valid, exp: deps.now().getTime() / 1000 + 60, ...invalid });
      expectFailedSignIn(await completeOAuth(testApp, "google", await startOAuth(testApp)), "/g/abc");
    }
    reply = () => Response.json({ id_token: "malformed" });
    expectFailedSignIn(await completeOAuth(testApp, "google", await startOAuth(testApp)), "/g/abc");
    expect(db.query("SELECT id FROM accounts").all()).toEqual([]);
    expect(db.query("SELECT token_hash FROM sessions").all()).toEqual([]);
  });

  test("rate-limits both OAuth callbacks per IP", async () => {
    const { app } = setup({ ...oauthEnv, TRUST_PROXY: "1" });
    const client = { headers: { "X-Forwarded-For": "192.0.2.1" } };
    for (let i = 0; i < 20; i++) {
      const provider = i % 2 ? "google" : "microsoft";
      expect((await app.request("/auth/" + provider + "/callback", client)).status).toBe(303);
    }
    expect((await app.request("/auth/google/callback", client)).status).toBe(429);
    expect((await app.request("/auth/microsoft/callback", client)).status).toBe(429);
    const other = await app.request("/auth/google/callback", { headers: { "X-Forwarded-For": "192.0.2.2" } });
    expect(other.status).toBe(303);
  });
});
