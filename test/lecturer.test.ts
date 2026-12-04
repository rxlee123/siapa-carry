import { afterEach, beforeEach, expect, test } from "bun:test";
import type { GroupState } from "../src/groups/store.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

let testApp: TestApp;
beforeEach(() => { testApp = createTestApp({ env: { PUBLIC_URL: "https://example.test" } }); });
afterEach(() => { testApp.close(); });

function request(method: string, path: string, cookie?: string, body?: unknown, extraHeaders?: Record<string, string>) {
  const headers = new Headers(extraHeaders);
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return testApp.app.request(path, { method, headers, body: JSON.stringify(body) });
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error: { code } });
}

async function createGroup() {
  const leader = await devLogin(testApp, "Aisyah");
  const res = await request("POST", "/api/groups", leader, {
    title: "Campus garden", dueDate: "2026-12-20", brief: "Make a plan.\nInclude <costs>.",
  });
  expect(res.status).toBe(201);
  const { id } = await res.json() as { id: string };
  const api = `/api/groups/${id}`;
  return {
    id, leader, api, page: `/g/${id}`,
    async join(name: string) {
      const cookie = await devLogin(testApp, name);
      const res = await request("POST", api + "/join", cookie, {});
      expect(res.status).toBe(200);
      const { memberId } = await res.json() as { memberId: number };
      return { cookie, memberId };
    },
    async toggle(on: boolean) {
      const res = await request("POST", api + "/lecturer-link", leader, { on });
      expect(res.status).toBe(200);
      return await res.json() as { on: boolean; url: string | null };
    },
    async state(cookie?: string) {
      const res = await request("GET", api + "/state", cookie);
      expect(res.status).toBe(200);
      return await res.json() as GroupState;
    },
  };
}

test("only the Group Leader can turn on a Lecturer Link, and the request needs a boolean", async () => {
  const group = await createGroup();
  const member = await group.join("Priya");
  const path = group.api + "/lecturer-link";
  await expectError(await request("POST", path, undefined, { on: true }), 401, "sign_in_required");
  await expectError(await request("POST", path, member.cookie, { on: true }), 403, "leader_only");
  await expectError(await request("POST", path, group.leader, { on: "true" }), 400, "invalid");
  for (const id of ["invalid", "A".repeat(22)]) {
    await expectError(await request("POST", `/api/groups/${id}/lecturer-link`, group.leader, { on: true }), 404, "not_found");
  }
  const link = await group.toggle(true);
  expect(link.on).toBe(true);
  expect(link.url).toMatch(/^https:\/\/example\.test\/l\/[A-Za-z0-9_-]{22}$/);
});

test("a public Lecturer visit shows read-only progress and records only the latest GET timestamp", async () => {
  const group = await createGroup();
  const created = await request("POST", group.api + "/tasks", group.leader, {
    title: "Draw the layout", description: "Mark each plot.", effort: 5,
  });
  expect(created.status).toBe(201);
  const taskApi = `/api/tasks/${(await created.json() as { id: number }).id}`;
  expect((await request("POST", taskApi + "/claim", group.leader, {})).status).toBe(200);
  expect((await request("POST", taskApi + "/finish", group.leader, { evidenceUrl: "https://example.org/layout" })).status).toBe(200);
  const path = new URL((await group.toggle(true)).url!).pathname;
  const lastOpened = () => testApp.db.query("SELECT lecturer_last_opened_at FROM groups WHERE id = ?").values(group.id);
  expect(lastOpened()).toEqual([[null]]);
  const head = await request("HEAD", path);
  expect(head.status).toBe(200);
  expect(await head.text()).toBe("");
  expect(lastOpened()).toEqual([[null]]);

  testApp.advanceMs(60_000);
  const res = await request("GET", path);
  expect(res.status).toBe(200);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const html = await res.text();
  for (const fragment of [
    "<h1>Campus garden</h1>", 'datetime="2026-12-20"', "Lecturer view (read-only)",
    ">Tasks</h2>", "Draw the layout", "Mark each plot.",
    'class="effort-bar"', 'id="effort-legend"', ">Receipt</h2>", "self-reported", "100% of Group Effort", ">Change log</h2>",
    "Aisyah turned on the Lecturer Link.", "Aisyah finished the Task",
    'href="https://example.org/layout" target="_blank" rel="noopener noreferrer nofollow ugc"',
  ]) expect(html).toContain(fragment);
  // The Brief is omitted from the Lecturer view; only the Group title and progress are shown.
  expect(html).not.toContain('class="brief-text"');
  expect(html).not.toContain("Make a plan.");
  // The footer's language switch is the only allowed button and form-free markup.
  for (const fragment of [group.id, "/g/", "<form", "data-group-page", "Sign in to join", "data-task-action"])
    expect(html).not.toContain(fragment);
  expect(html).not.toMatch(/<script(?!\s+src=)|\s(?:style|on\w+)=/i);
  const footer = html.slice(html.indexOf("<footer"));
  expect(footer).toContain('data-lang="en"');
  expect(footer).toContain('data-lang="ms"');
  expect(lastOpened()).toEqual([["2026-12-02T10:01:00.000Z"]]);

  // A signed-in browser visiting the public view also leaves no account activity behind.
  testApp.advanceMs(7_200_000);
  expect((await request("GET", path, group.leader)).status).toBe(200);
  expect(lastOpened()).toEqual([["2026-12-02T12:01:00.000Z"]]);
  expect(testApp.db.query("SELECT last_seen_at FROM accounts").values()).toEqual([["2026-12-02T10:00:00.000Z"]]);
});

test("the Lecturer view omits private Group links pasted into a Brief, Task, or Evidence", async () => {
  const group = await createGroup();
  const groupUrl = testApp.deps.config.publicUrl + group.page;
  const encodedGroupUrl = testApp.deps.config.publicUrl + "/g/" +
    Array.from(group.id, (ch) => "%" + ch.charCodeAt(0).toString(16)).join("");
  expect((await request("PATCH", group.api, group.leader, { brief: `See ${groupUrl}.` })).status).toBe(200);
  const created = await request("POST", group.api + "/tasks", group.leader, {
    title: `Review ${group.id}`, description: `Compare against ${groupUrl}`, effort: 2,
  });
  expect(created.status).toBe(201);
  const taskApi = `/api/tasks/${(await created.json() as { id: number }).id}`;
  expect((await request("POST", taskApi + "/claim", group.leader, {})).status).toBe(200);
  expect((await request("POST", taskApi + "/finish", group.leader, { evidenceUrl: encodedGroupUrl })).status).toBe(200);
  const res = await request("GET", new URL((await group.toggle(true)).url!).pathname);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("[private Group link hidden]");
  expect(html).not.toContain(group.id);
  expect(html).not.toContain("/g/");
  expect(html).not.toContain("Evidence link</a>");
});

test("the Lecturer change log shows the latest 20 events", async () => {
  const group = await createGroup();
  for (let n = 0; n < 20; n++) {
    expect((await request("POST", group.api + "/tasks", group.leader, { title: `Task ${n}`, effort: 1 })).status).toBe(201);
  }
  const res = await request("GET", new URL((await group.toggle(true)).url!).pathname);
  expect(res.status).toBe(200);
  const html = await res.text();
  const changeLog = html.split(">Change log</h2>")[1]!;
  expect(changeLog.match(/data-local-time=/g)).toHaveLength(20);
  expect(changeLog).toContain("Aisyah turned on the Lecturer Link.");
  expect(changeLog).toContain("Aisyah added the Task “Task 19”.");
  expect(changeLog).not.toContain("Aisyah added the Task “Task 0”.");
  expect(changeLog).not.toContain("Aisyah created the Group.");
});

test("turning off revokes the Lecturer Link immediately; turning it on again issues a new token", async () => {
  const group = await createGroup();
  const url = (await group.toggle(true)).url!;
  const path = new URL(url).pathname;
  const token = path.slice(3);
  const json = { Accept: "application/json" };
  for (const method of ["POST", "PATCH", "DELETE", "OPTIONS"]) {
    await expectError(await request(method, path, undefined, undefined, json), 404, "not_found");
  }
  await expectError(await request("POST", `/api/groups/${token}/join`, group.leader, {}), 404, "not_found");
  await expectError(await request("GET", "/l/invalid", undefined, undefined, json), 404, "not_found");
  expect((await request("GET", path)).status).toBe(200);
  expect(await group.toggle(false)).toEqual({ on: false, url: null });
  expect((await group.state(group.leader)).lecturerLink).toEqual({ on: false, url: null, lastOpenedAt: null, showNamePrompt: false });
  await expectError(await request("GET", path, undefined, undefined, json), 404, "not_found");
  const newUrl = (await group.toggle(true)).url!;
  expect(newUrl).not.toBe(url);
  expect((await group.state(group.leader)).lecturerLink.lastOpenedAt).toBeNull();
  expect((await request("GET", new URL(newUrl).pathname)).status).toBe(200);

  const rows = testApp.db.query("SELECT kind, detail FROM events WHERE kind LIKE 'lecturer_link_%' ORDER BY id").all();
  expect(rows).toEqual([
    { kind: "lecturer_link_on", detail: "{}" },
    { kind: "lecturer_link_off", detail: "{}" },
    { kind: "lecturer_link_on", detail: "{}" },
  ]);
});

test("all Members see the Lecturer banner and have an independent name prompt; only the Group Leader sees the URL", async () => {
  const group = await createGroup();
  const priya = await group.join("Priya");
  const weiJie = await group.join("Wei Jie");
  const nonMember = await devLogin(testApp, "Visitor");
  const page = async (cookie?: string) => (await request("GET", group.page, cookie)).text();
  const leaderBefore = await page(group.leader);
  expect(leaderBefore).toContain("title, due date, Tasks, Effort bar, Receipt, Evidence links, and change log");
  expect(leaderBefore).toContain("Turn on</button>");

  const url = (await group.toggle(true)).url!;
  const token = new URL(url).pathname.slice(3);
  const leaderHtml = await page(group.leader);
  expect(leaderHtml).toContain(url);
  expect(leaderHtml).toContain("Turn off</button>");
  expect((await group.state(group.leader)).lecturerLink).toEqual({ on: true, lastOpenedAt: null, showNamePrompt: true, url });
  for (const cookie of [group.leader, priya.cookie, weiJie.cookie]) {
    const html = await page(cookie);
    expect(html).toContain("Your lecturer can see this Group.");
    expect(html).toContain("Not opened yet.");
    expect(html).toContain('href="/me">Set your display name to the one your lecturer knows</a>');
    expect(html).toContain("Dismiss</button>");
  }
  for (const cookie of [priya.cookie, weiJie.cookie, nonMember, undefined]) {
    const state = await group.state(cookie);
    expect(state.lecturerLink).toEqual(cookie === priya.cookie || cookie === weiJie.cookie
      ? { on: true, lastOpenedAt: null, showNamePrompt: true } : { on: true, lastOpenedAt: null });
    expect(JSON.stringify(state)).not.toContain(token);
    const html = await page(cookie);
    expect(html).not.toContain(token);
    expect(html).not.toContain("data-lecturer-toggle");
  }
  expect(await page(nonMember)).not.toContain("Your lecturer can see this Group.");
  expect(await page()).not.toContain("Your lecturer can see this Group.");

  const dismiss = group.api + "/lecturer-prompt/dismiss";
  await expectError(await request("POST", dismiss, undefined, {}), 401, "sign_in_required");
  await expectError(await request("POST", dismiss, nonMember, {}), 403, "not_a_member");
  expect((await request("POST", dismiss, priya.cookie, {})).status).toBe(200);
  expect((await group.state(priya.cookie)).lecturerLink.showNamePrompt).toBe(false);
  expect(await page(priya.cookie)).toMatch(/hidden[^>]*data-lecturer-prompt/);
  expect((await group.state(weiJie.cookie)).lecturerLink.showNamePrompt).toBe(true);
  expect((await request("DELETE", `${group.api}/members/${weiJie.memberId}`, group.leader)).status).toBe(200);
  await expectError(await request("POST", dismiss, weiJie.cookie, {}), 403, "not_a_member");

  testApp.advanceMs(60_000);
  await request("GET", new URL(url).pathname);
  expect((await group.state(priya.cookie)).lecturerLink).toEqual({
    on: true, lastOpenedAt: "2026-12-02T10:01:00.000Z", showNamePrompt: false,
  });
  const memberHtml = await page(priya.cookie);
  expect(memberHtml).toContain("Last opened:");
  expect(memberHtml).toContain('<time data-local-time="true" datetime="2026-12-02T10:01:00.000Z">');
  await group.toggle(false);
  expect((await group.state(priya.cookie)).lecturerLink).toEqual({ on: false, lastOpenedAt: null, showNamePrompt: false });
  await group.toggle(true);
  expect((await group.state(priya.cookie)).lecturerLink.showNamePrompt).toBe(true);
});
