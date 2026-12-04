import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { GroupState } from "../src/groups/store.ts";
import { runRetentionCleanup } from "../src/retention.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

const unexpectedAiCall = () => { throw new Error("Sample Groups must not call AI"); };
const draftTasks = mock(unexpectedAiCall);
const readImage = mock(unexpectedAiCall);
let testApp: TestApp;
beforeEach(() => {
  draftTasks.mockClear();
  readImage.mockClear();
  testApp = createTestApp({
    ai: { available: true, draftTasks, readImage },
    env: { PUBLIC_URL: "https://siapa.example", TRUST_PROXY: "1" },
  });
});
afterEach(() => {
  testApp.close();
  expect(draftTasks).not.toHaveBeenCalled();
  expect(readImage).not.toHaveBeenCalled();
});

type RequestHeaders = Record<string, string>;
function request(method: string, path: string, options: { cookie?: string; actor?: number; body?: unknown; headers?: RequestHeaders } = {}) {
  const headers = new Headers(options.headers);
  headers.set("Origin", headers.get("Origin") ?? testApp.deps.config.publicOrigin);
  if (options.cookie) headers.set("Cookie", options.cookie);
  if (options.actor !== undefined) headers.set("X-Sample-Member", String(options.actor));
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  return testApp.app.request(path, { method, headers, body: JSON.stringify(options.body) });
}

async function createSample(headers?: RequestHeaders) {
  const res = await request("POST", "/sample", { headers });
  expect(res.status).toBe(303);
  const path = res.headers.get("Location")!;
  expect(path).toMatch(/^\/g\/[A-Za-z0-9_-]{22}$/);
  const setCookie = res.headers.getSetCookie()[0]!;
  const cookie = setCookie.split(";", 1)[0]!;
  const id = path.split("/").at(-1)!;
  const apiPath = `/api/groups/${id}`;
  return { id, path, apiPath, setCookie, cookie };
}

async function state(apiPath: string, cookie?: string, actor?: number): Promise<GroupState> {
  const res = await request("GET", apiPath + "/state", { cookie, actor });
  expect(res.status).toBe(200);
  return await res.json() as GroupState;
}

test("a visitor creates a prewritten Sample Group without signing in or calling AI", async () => {
  const { apiPath, setCookie, cookie, path } = await createSample({ Cookie: "lang=ms" });
  expect(setCookie).toMatch(/; HttpOnly\b/i);
  expect(setCookie).toMatch(/; Secure\b/i);
  expect(setCookie).toMatch(/; SameSite=Lax\b/i);
  expect(setCookie).toMatch(/; Max-Age=86400\b/i);

  const { group, viewer, members, tasks, events, ai } = await state(apiPath, cookie);
  const [you, aisyah, weiJie, priya] = members;
  expect(group).toMatchObject({
    isSample: true,
    dueDate: "2026-12-12",
    title: "Pembentangan kumpulan: kesan media sosial terhadap kesihatan mental pelajar",
  });
  expect(group.brief).toContain("peer-reviewed");
  expect(viewer).toMatchObject({ signedIn: false, isMember: true, isLeader: true, memberId: you!.id });
  expect(members.map(({ displayName, role }) => [displayName, role])).toEqual([
    ["You", "leader"], ["Aisyah", "member"], ["Wei Jie", "member"], ["Priya", "member"],
  ]);
  expect(tasks).toHaveLength(10);
  for (const task of tasks) {
    expect([1, 2, 3, 5, 8]).toContain(task.effort);
    expect(task.title).not.toBe("");
    expect(task.description).not.toBe("");
  }
  const heldBy = (id: number) => tasks.filter((task) => task.holderMemberId === id);
  expect(heldBy(you!.id)).toEqual([]);
  const evidence = heldBy(aisyah!.id)[0]!.evidenceUrl!;
  expect(evidence).toMatch(/^https:\/\//);
  expect(heldBy(aisyah!.id)).toMatchObject([
    { status: "done", doneAt: "2026-12-02T10:00:00.000Z" },
    { status: "claimed", doneAt: null, evidenceUrl: null },
  ]);
  expect(heldBy(weiJie!.id)).toMatchObject([{ status: "claimed" }]);
  expect(heldBy(priya!.id)).toEqual([]);
  expect(tasks.filter((task) => task.status === "open" && task.holderMemberId === null)).toHaveLength(7);
  expect(events).toMatchObject([{ kind: "group_created", memberId: you!.id }]);
  expect(ai.canDraft).toBe(false);
  const receipt = await (await request("GET", path + "/receipt")).text();
  expect(receipt).toContain("self-reported");
  expect(receipt).toContain(evidence);

  const json = await request("POST", "/sample", { headers: { Accept: "application/json" } });
  expect(json.status).toBe(201);
  const { id } = await json.json() as { id: string };
  expect(json.headers.get("Location")).toBe(`/g/${id}`);
});

test("the Sample Group Leader can run a balanced Split and each Member can act on their own Tasks", async () => {
  const { apiPath, cookie, path } = await createSample();
  const { members } = await state(apiPath, cookie);
  const [you, aisyah, weiJie, priya] = members;
  const split = await request("POST", apiPath + "/split", { cookie, actor: you!.id, body: {} });
  expect(split.status).toBe(200);
  const result = await split.json() as { state: GroupState };
  expect(result.state.tasks.filter((task) => task.status === "proposed")).toHaveLength(7);
  expect(result.state.effort.members.map((member) => member.totalEffort + member.proposedEffort)).toEqual([8, 8, 8, 8]);

  for (const member of [priya!, aisyah!, weiJie!]) {
    const actor = member.id;
    const { viewer, tasks } = await state(apiPath, cookie, actor);
    expect(viewer).toMatchObject({ memberId: actor, isMember: true, isLeader: false });
    const task = tasks.find((task) => task.actions.includes("accept"))!;
    expect(task.holderMemberId).toBe(actor);
    expect((await request("POST", `/api/tasks/${task.id}/accept`, { cookie, body: {} })).status).toBe(403);
    expect((await request("POST", apiPath + "/split", { cookie, actor, body: {} })).status).toBe(403);
    expect((await request("POST", `/api/tasks/${task.id}/accept`, { cookie, actor, body: {} })).status).toBe(200);
    expect((await request("POST", `/api/tasks/${task.id}/finish`, { cookie, actor, body: {} })).status).toBe(200);
    const url = "https://example.com/finished-work";
    expect((await request("PATCH", `/api/tasks/${task.id}/evidence`, {
      cookie, actor, body: { evidenceUrl: url },
    })).status).toBe(200);
    const updated = await state(apiPath, cookie, actor);
    expect(updated.tasks.find(({ id }) => id === task.id)).toMatchObject({
      status: "done", holderMemberId: actor, evidenceUrl: url,
    });
    expect(updated.events[0]).toMatchObject({ kind: "task_evidence_updated", memberId: actor });
  }
  const receipt = await (await request("GET", path + "/receipt")).text();
  expect(receipt).toContain("https://example.com/finished-work");
});

test("the Sample Group Leader can edit and delete the Group and manage its Tasks", async () => {
  const { apiPath, cookie } = await createSample();
  const { members } = await state(apiPath, cookie);
  const priya = members[3]!;
  const title = "Revised Sample Group";
  expect((await request("PATCH", apiPath, { cookie, body: { title } })).status).toBe(200);
  const create = await request("POST", apiPath + "/tasks", { cookie, body: { title: "Make handouts", effort: 2 } });
  expect(create.status).toBe(201);
  const { id } = await create.json() as { id: number };
  const taskPath = `/api/tasks/${id}`;
  const patch = { title: "Print handouts", effort: 1, position: 0 };
  expect((await request("PATCH", taskPath, { cookie, actor: priya.id, body: patch })).status).toBe(403);
  expect((await request("PATCH", taskPath, { cookie, body: patch })).status).toBe(200);
  expect((await request("POST", taskPath + "/assign", {
    cookie, body: { status: "claimed", holderMemberId: priya.id },
  })).status).toBe(200);
  let updated = await state(apiPath, cookie);
  expect(updated.group.title).toBe(title);
  expect(updated.tasks[0]).toMatchObject({ id, ...patch, status: "claimed", holderMemberId: priya.id });
  expect((await request("DELETE", taskPath, { cookie })).status).toBe(200);
  updated = await state(apiPath, cookie);
  expect(updated.tasks.some((task) => task.id === id)).toBe(false);
  expect((await request("DELETE", apiPath, { cookie, body: { confirmTitle: title } })).status).toBe(200);
  expect((await request("GET", apiPath + "/state", { cookie })).status).toBe(404);
});

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error: { code } });
}

test("a Sample Group cookie grants no rights in other Groups or on the account page", async () => {
  const sample = await createSample();
  const other = await createSample();
  const account = await devLogin(testApp);
  const created = await request("POST", "/api/groups", { cookie: account, body: { title: "Regular Group", dueDate: "2026-12-17" } });
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const real = `/api/groups/${id}`;
  const added = await request("POST", real + "/tasks", { cookie: account, body: { title: "Regular Task", effort: 1 } });
  expect(added.status).toBe(201);
  const { id: taskId } = await added.json() as { id: number };
  const otherState = await state(other.apiPath, other.cookie);
  const otherTask = otherState.tasks.find((task) => task.status === "open")!.id;
  const otherActor = otherState.viewer.memberId!;

  for (const apiPath of [real, other.apiPath]) {
    // Group links still allow the usual public read, but grant no Member abilities.
    const { viewer, tasks } = await state(apiPath, sample.cookie, otherActor);
    expect(viewer).toEqual({ signedIn: false, isMember: false, isLeader: false, memberId: null });
    expect(tasks.every((task) => task.actions.length === 0)).toBe(true);
    await expectError(await request("POST", apiPath + "/split", { cookie: sample.cookie, body: {} }), 401, "sign_in_required");
    await expectError(await request("PATCH", apiPath, { cookie: sample.cookie, body: { title: "Different title" } }), 401, "sign_in_required");
  }
  for (const target of [taskId, otherTask, 50_000]) {
    const path = `/api/tasks/${target}`;
    const cookie = sample.cookie;
    await expectError(await request("POST", path + "/claim", { cookie, actor: otherActor, body: {} }), 401, "sign_in_required");
    await expectError(await request("PATCH", path, { cookie, body: { title: "Different title" } }), 401, "sign_in_required");
    await expectError(await request("PATCH", path + "/evidence", { cookie, body: { evidenceUrl: null } }), 401, "sign_in_required");
    await expectError(await request("DELETE", path, { cookie }), 401, "sign_in_required");
  }
  await expectError(await request("GET", sample.apiPath + "/state", {
    cookie: sample.cookie, actor: otherActor,
  }), 403, "invalid_sample_member");
  expect((await request("GET", "/me", { cookie: sample.cookie })).headers.get("Location")).toBe("/login?next=%2Fme");
  await expectError(await request("DELETE", "/api/me", { cookie: sample.cookie }), 401, "sign_in_required");

  // If both cookies are present, a real Group uses only the account's membership.
  expect((await state(real, `${sample.cookie}; ${account}`, otherActor)).viewer.isLeader).toBe(true);
});

test("Sample Groups reject joining and AI drafting, even for a signed-in visitor", async () => {
  const { apiPath, cookie } = await createSample();
  const account = await devLogin(testApp);
  for (const cookies of [cookie, `${cookie}; ${account}`]) {
    await expectError(await request("POST", apiPath + "/join", { cookie: cookies, body: {} }), 403, "sample_group");
    await expectError(await request("POST", apiPath + "/draft", { cookie: cookies, body: {} }), 403, "sample_group");
  }
});

test("a modified Sample Group cookie grants no Member rights", async () => {
  const { apiPath, cookie } = await createSample();
  const start = cookie.indexOf("=") + 1;
  const tampered = cookie.slice(0, start) + (cookie[start] === "A" ? "B" : "A") + cookie.slice(start + 1);
  expect((await state(apiPath, tampered)).viewer.isMember).toBe(false);
  await expectError(await request("POST", apiPath + "/split", { cookie: tampered, body: {} }), 401, "sign_in_required");
});

test("a Sample Group session expires after 24 hours and retention deletes the Group", async () => {
  const { apiPath, cookie, path } = await createSample();
  testApp.advanceMs(24 * 60 * 60_000 - 1);
  expect((await state(apiPath, cookie)).viewer.isLeader).toBe(true);
  expect(runRetentionCleanup(testApp.db, testApp.deps.now()).sampleGroups).toBe(0);
  testApp.advanceMs(2);
  expect((await state(apiPath, cookie)).viewer.isMember).toBe(false);
  await expectError(await request("POST", apiPath + "/split", { cookie, body: {} }), 401, "sign_in_required");
  expect(runRetentionCleanup(testApp.db, testApp.deps.now()).sampleGroups).toBe(1);
  await expectError(await request("GET", apiPath + "/state", { cookie }), 404, "not_found");
  expect((await request("GET", path + "/receipt", { cookie })).status).toBe(404);
});

test("Sample Group creation allows ten requests per IP per hour in each app", async () => {
  const headers = { Accept: "application/json", "X-Forwarded-For": "192.0.2.1" };
  const create = () => request("POST", "/sample", { headers });
  for (let count = 0; count < 10; count++) expect((await create()).status).toBe(201);
  await expectError(await create(), 429, "rate_limited");
  expect((await request("POST", "/sample", { headers: { ...headers, "X-Forwarded-For": "192.0.2.2" } })).status).toBe(201);
  const independent = createTestApp({ env: { TRUST_PROXY: "1" } });
  try {
    const response = await independent.app.request("/sample", { method: "POST", headers });
    expect(response.status).toBe(201);
    expect(response.headers.getSetCookie()[0]).not.toMatch(/; Secure\b/i);
  } finally {
    independent.close();
  }
  testApp.advanceMs(60 * 60_000);
  expect((await create()).status).toBe(201);
});

test("the landing form and guided Sample Group page work with strict CSP", async () => {
  const landing = await request("GET", "/");
  const landingHtml = await landing.text();
  expect(landingHtml).toMatch(/<form method="post" action="\/sample"[^>]*data-sample-start[^>]*><button class="button button-secondary" type="submit">Try a sample assignment<\/button>/);
  expect(landingHtml).toMatch(/class="button button-primary" href="\/new">[\s\S]*Start a Group/);
  expect(landing.headers.get("Content-Security-Policy")).toContain("form-action 'self'");
  expect((await request("POST", "/sample", { headers: { Origin: "https://different.example" } })).status).toBe(403);

  const { path, apiPath, cookie } = await createSample();
  const page = await (await request("GET", path, { cookie })).text();
  expect(page).toContain('class="sample-badge" title="Sample Group">Sample</p>');
  expect(page).toContain('class="sample-steps"');
  expect(page).toContain("Suggest a fair split");
  expect(page).toContain("Accept it, then mark it Done");
  expect(page).toContain(`href="${path}/receipt">Open the Receipt</a>`);
  expect(page).toContain('href="/login?next=/new">Start your own Group</a>');
  expect(page).toContain("Viewing as:");
  expect(page).not.toContain("data-task-draft");
  expect(page).not.toContain("data-brief-upload");
  for (const member of ["You", "Aisyah", "Wei Jie", "Priya"]) expect(page).toContain(`>${member}</option>`);
  expect(landingHtml + page).not.toMatch(/<script\b(?![^>]*\bsrc=)|\s(?:on\w+|style)\s*=/i);

  const { members } = await state(apiPath, cookie);
  const actor = members.find((member) => member.displayName === "Priya")!.id;
  const switched = await (await request("GET", path + `?as=${actor}`, { cookie })).text();
  expect(switched).toContain(`data-sample-member="${actor}"`);
  expect(switched).toContain(`value="${actor}" selected="">Priya</option>`);
  expect(switched).not.toContain("data-group-split");
  const publicPage = await (await request("GET", path)).text();
  expect(publicPage).not.toContain("Viewing as:");
  const account = await devLogin(testApp);
  const signedIn = await (await request("GET", path, { cookie: `${cookie}; ${account}` })).text();
  expect(signedIn).toContain('href="/new">Start your own Group</a>');
});
