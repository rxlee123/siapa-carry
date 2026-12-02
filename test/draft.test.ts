import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { AI_TIMEOUT_MS, createFakeAiClient, type AiErrorKind } from "../src/ai/index.ts";
import type { GroupState } from "../src/groups/store.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

let testApp: TestApp;
beforeEach(() => { testApp = createTestApp(); });
afterEach(() => { testApp.close(); });

function request(method: string, path: string, cookie?: string, body?: unknown) {
  const headers = new Headers({ Origin: testApp.deps.config.publicOrigin });
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return testApp.app.request(path, { method, headers, body: JSON.stringify(body) });
}

async function createGroup(leader?: string, brief = "Write a report about a campus garden.") {
  leader ??= await devLogin(testApp, "Aisyah");
  const res = await request("POST", "/api/groups", leader, { title: "Campus garden", dueDate: "2026-12-20", brief });
  expect(res.status).toBe(201);
  const { id } = await res.json() as { id: string };
  const path = `/api/groups/${id}`;
  const state = async (cookie = leader) => {
    const res = await request("GET", path + "/state", cookie);
    expect(res.status).toBe(200);
    return await res.json() as GroupState;
  };
  return { id, path, leader, state, draft: (cookie = leader) => request("POST", path + "/draft", cookie, {}) };
}

async function expectError(res: Response, status: number, code: string, message?: string) {
  expect(res.status).toBe(status);
  const body = await res.json();
  expect(body).toMatchObject({ error: { code, ...(message && { message }) } });
}

function useAi(ai: typeof testApp.deps.ai) {
  testApp.close();
  testApp = createTestApp({ ai });
}

test("only a signed-in Group Leader can see the draft button, and unavailable AI opens manual entry", async () => {
  const { id, leader, state } = await createGroup();
  expect((await state()).ai).toEqual({ available: true, redraftsUsed: 0, maxRedrafts: 3, canDraft: true, isRedraft: false });
  const leaderPage = await (await request("GET", `/g/${id}`, leader)).text();
  expect(leaderPage).toContain("data-task-draft");
  expect(leaderPage).toContain(">Draft Tasks</button>");
  expect(leaderPage).toContain('data-task-editor="create" hidden');
  const publicPage = await (await request("GET", `/g/${id}`)).text();
  expect(publicPage).not.toContain("data-task-draft");

  useAi({ ...createFakeAiClient({ failWith: "unavailable" }), available: false });
  const disabled = await createGroup();
  expect((await disabled.state()).ai).toMatchObject({ available: false, canDraft: false });
  const html = await (await request("GET", `/g/${disabled.id}`, disabled.leader)).text();
  expect(html).not.toContain("data-task-draft");
  expect(html).toContain('data-task-editor="create">');
  expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)|\s(?:on\w+|style)\s*=/i);
});

test("the first draft sends Group context to AI, opens eight Tasks and records the call", async () => {
  const fake = createFakeAiClient();
  let input: Parameters<typeof fake.draftTasks>[0] | undefined;
  useAi({ ...fake, draftTasks: (fields, signal) => {
    input = fields;
    expect(signal).toBeInstanceOf(AbortSignal);
    return fake.draftTasks(fields, signal);
  } });
  const group = await createGroup();
  const member = await devLogin(testApp, "Wei Jie");
  expect((await request("POST", group.path + "/join", member, {})).status).toBe(200);
  const res = await group.draft(group.leader + "; lang=ms");
  expect(res.status).toBe(200);
  expect(input).toEqual({ brief: "Write a report about a campus garden.", dueDate: "2026-12-20", memberCount: 2, locale: "ms" });
  const { tasks, events } = await group.state();
  expect(tasks).toHaveLength(8);
  tasks.forEach((task, position) => expect(task).toMatchObject({ status: "open", holderMemberId: null, position }));
  expect(events[0]).toMatchObject({ kind: "tasks_drafted", detail: { count: 8, redraft: false } });
  expect(testApp.db.query("SELECT account_id, group_id, kind, created_at FROM ai_calls").all()).toEqual([
    { account_id: 1, group_id: group.id, kind: "draft", created_at: testApp.deps.now().toISOString() },
  ]);
  expect((await group.state()).ai).toMatchObject({ isRedraft: true, redraftsUsed: 0 });
});

const MANUAL = " You can add Tasks manually below.";
const AI_ERRORS = [
  ["unavailable", 503, "AI is off on this site."],
  ["timeout", 504, "AI took too long."],
  ["rate_limited", 429, "Too many requests, try again in a minute."],
  ["no_credit", 503, "AI credit has run out, so type the Tasks."],
  ["bad_output", 502, "AI couldn't read this Brief."],
  ["upstream", 502, "AI couldn't draft Tasks right now."],
] as const satisfies ReadonlyArray<readonly [AiErrorKind, number, string]>;

test.each(AI_ERRORS)("AI error %s offers manual entry without changing Tasks or redraft history", async (kind, status, message) => {
  useAi(createFakeAiClient({ failWith: kind }));
  const group = await createGroup();
  await expectError(await group.draft(), status, `ai_${kind}`, message + MANUAL);
  const { tasks, events, ai } = await group.state();
  expect(tasks).toEqual([]);
  expect(events.map((event) => event.kind)).toEqual(["group_created"]);
  expect(ai).toMatchObject({ isRedraft: false, redraftsUsed: 0 });
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([{ kind: "draft" }]);
});

test("drafting stops at the deadline even if the provider ignores the abort", async () => {
  let signal: AbortSignal | undefined;
  useAi({ ...createFakeAiClient(), draftTasks: (_input, abortSignal) => {
    signal = abortSignal;
    return new Promise(() => {});
  } });
  const group = await createGroup();
  const schedule = globalThis.setTimeout;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, delay?: number) =>
    schedule(callback, delay === AI_TIMEOUT_MS ? 0 : delay)) as typeof setTimeout);
  try {
    await expectError(await group.draft(), 504, "ai_timeout", "AI took too long." + MANUAL);
    expect(timer.mock.calls.some(([, delay]) => delay === 45_000)).toBe(true);
    expect(signal?.aborted).toBe(true);
  } finally {
    timer.mockRestore();
  }
});

test("draft requires the Group Leader and a non-blank Brief, and never calls AI for Sample Groups", async () => {
  const group = await createGroup();
  await expectError(await request("POST", group.path + "/draft", undefined, {}), 401, "sign_in_required");
  const member = await devLogin(testApp, "Wei Jie");
  expect((await request("POST", group.path + "/join", member, {})).status).toBe(200);
  expect((await group.state(member)).ai.canDraft).toBe(false);
  await expectError(await group.draft(member), 403, "leader_only");
  for (const id of ["invalid", "x".repeat(22)]) {
    await expectError(await request("POST", `/api/groups/${id}/draft`, group.leader, {}), 404, "not_found", "We couldn't find that page.");
  }
  const empty = await createGroup(group.leader, " \n\t");
  await expectError(await empty.draft(), 400, "brief_required", "Save a Brief before drafting." + MANUAL);

  // Sample Group creation is a later ticket; mark the fixture as a Sample Group here.
  testApp.db.query("UPDATE groups SET is_sample = 1 WHERE id = ?").run(group.id);
  await expectError(await group.draft(), 403, "sample_group");
  expect((await group.state()).ai.canDraft).toBe(false);
  const html = await (await request("GET", `/g/${group.id}`, group.leader)).text();
  expect(html).not.toContain("data-task-draft");
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
});

test("unconfigured AI does not record a call or invoke the provider", async () => {
  useAi({ ...createFakeAiClient(), available: false });
  const group = await createGroup();
  await expectError(await group.draft(), 503, "ai_unavailable", "AI is off on this site." + MANUAL);
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
});

test("a redraft replaces only open Tasks and keeps proposed, claimed and done Tasks untouched", async () => {
  const group = await createGroup();
  expect((await group.draft()).status).toBe(200);
  const initial = await group.state();
  const [open, proposed, claimed, done] = initial.tasks;
  const act = (id: number, action: string, body: unknown = {}) => request("POST", `/api/tasks/${id}/${action}`, group.leader, body);
  expect((await act(proposed!.id, "assign", { status: "proposed", holderMemberId: initial.viewer.memberId })).status).toBe(200);
  expect((await act(claimed!.id, "claim")).status).toBe(200);
  expect((await act(done!.id, "claim")).status).toBe(200);
  expect((await act(done!.id, "finish", { evidenceUrl: "https://example.com/work" })).status).toBe(200);
  const before = await group.state();
  testApp.advanceMs(1_000);
  expect((await group.draft()).status).toBe(200);
  const { tasks, events } = await group.state();
  expect(tasks).toHaveLength(11);
  expect(tasks.filter((task) => task.status !== "open")).toEqual(before.tasks.filter((task) => task.status !== "open"));
  expect(tasks.some((task) => task.id === open!.id)).toBe(false);
  expect(tasks.slice(3).map((task) => task.position)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  expect(events[0]).toMatchObject({ kind: "tasks_drafted", detail: { count: 8, redraft: true } });
  const html = await (await request("GET", `/g/${group.id}`, group.leader)).text();
  expect(html).toContain(">Redraft open Tasks</button>");
});

test("one initial draft plus three redrafts are allowed even when the first draft is deleted", async () => {
  const group = await createGroup();
  expect((await group.draft()).status).toBe(200);
  for (const { id } of (await group.state()).tasks) {
    expect((await request("DELETE", `/api/tasks/${id}`, group.leader)).status).toBe(200);
  }
  for (let redraftsUsed = 1; redraftsUsed <= 3; redraftsUsed++) {
    expect((await group.draft()).status).toBe(200);
    expect((await group.state()).ai).toMatchObject({ isRedraft: true, redraftsUsed, canDraft: redraftsUsed < 3 });
  }
  const before = await group.state();
  await expectError(await group.draft(), 429, "ai_redraft_cap", "This Group has used all 3 redrafts." + MANUAL);
  expect(await group.state()).toEqual(before);
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toHaveLength(4);
});

test("concurrent draft requests leave a single initial draft and only one call for the Group", async () => {
  let started!: () => void;
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { started = resolve; });
  const release = new Promise<void>((resolve) => { finish = resolve; });
  const fake = createFakeAiClient();
  useAi({ ...fake, draftTasks: async (input, signal) => {
    started();
    await release;
    return fake.draftTasks(input, signal);
  } });
  const group = await createGroup();
  const draft = group.draft();
  try {
    await pending;
    await expectError(await group.draft(), 409, "ai_in_progress");
  } finally {
    finish();
    expect((await draft).status).toBe(200);
  }
  const { tasks, ai } = await group.state();
  expect(tasks).toHaveLength(8);
  expect(ai).toMatchObject({ isRedraft: true, redraftsUsed: 0 });
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([{ kind: "draft" }]);
});

test("ten calls across Groups exhaust an account's rolling quota, including image reads", async () => {
  const first = await createGroup();
  const second = await createGroup(first.leader);
  const third = await createGroup(first.leader);
  const other = await createGroup(await devLogin(testApp, "Priya"));
  const { id: accountId } = testApp.db.query<{ id: number }, []>("SELECT id FROM accounts WHERE display_name = 'Aisyah'").get()!;
  testApp.db.query("INSERT INTO ai_calls (account_id, kind, created_at) VALUES (?, 'image', ?)")
    .run(accountId, testApp.deps.now().toISOString());
  testApp.advanceMs(1);
  for (let i = 0; i < 9; i++) {
    expect((await [first, second, third][i % 3]!.draft()).status).toBe(200);
  }
  const capMessage = "You've reached the limit of 10 AI calls in 24 hours." + MANUAL;
  await expectError(await third.draft(), 429, "ai_daily_cap", capMessage);
  expect((await other.draft()).status).toBe(200);
  testApp.advanceMs(24 * 60 * 60_000 - 2);
  await expectError(await third.draft(), 429, "ai_daily_cap", capMessage);
  testApp.advanceMs(1); // The image read is now exactly 24 hours old and no longer counts.
  expect((await third.draft()).status).toBe(200);
  testApp.advanceMs(1);
  expect((await second.draft()).status).toBe(200);
});

test("drafted Tasks fill only the available slots and a full Group stays unchanged", async () => {
  const group = await createGroup();
  for (let i = 0; i < 38; i++) {
    expect((await request("POST", group.path + "/tasks", group.leader, { title: `Manual Task ${i}`, effort: 1 })).status).toBe(201);
  }
  const res = await group.draft();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ count: 2, redraft: false });
  const { tasks } = await group.state();
  expect(tasks).toHaveLength(40);
  expect(tasks[0]?.title).toBe("Manual Task 0");
  for (const { id } of tasks) {
    expect((await request("POST", `/api/tasks/${id}/claim`, group.leader, {})).status).toBe(200);
  }
  const before = await group.state();
  await expectError(await group.draft(), 400, "task_limit_reached");
  expect(await group.state()).toEqual(before);
});
