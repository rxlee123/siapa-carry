import { afterEach, beforeEach, expect, test } from "bun:test";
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

const taskPath = (id: number) => `/api/tasks/${id}`;
const act = (id: number, action: string, cookie?: string, body: unknown = {}) =>
  request("POST", `${taskPath(id)}/${action}`, cookie, body);

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const { error } = await response.json() as { error: { code: string; message: string } };
  expect(error.code).toBe(code);
  expect(error.message).toBeTruthy();
  return error.message;
}

async function createGroup() {
  const leader = await devLogin(testApp, "Aisyah");
  const response = await request("POST", "/api/groups", leader, { title: "Campus garden", dueDate: "2026-12-20" });
  expect(response.status).toBe(201);
  const { id } = await response.json() as { id: string };
  const path = `/api/groups/${id}`;
  async function join(name: string) {
    const cookie = await devLogin(testApp, name);
    const response = await request("POST", path + "/join", cookie, {});
    expect(response.status).toBe(200);
    const { memberId } = await response.json() as { memberId: number };
    return { cookie, memberId };
  }
  async function state(cookie?: string) {
    const response = await request("GET", path + "/state", cookie);
    expect(response.status).toBe(200);
    return await response.json() as GroupState;
  }
  async function create(title: string, effort = 3, description?: string) {
    const response = await request("POST", path + "/tasks", leader, { title, effort, description });
    expect(response.status).toBe(201);
    return (await response.json() as { id: number }).id;
  }
  return { id, path, page: `/g/${id}`, leader, join, state, create };
}

test("only the Group Leader can add, edit, reorder and delete Tasks", async () => {
  const { path, leader, join, state, create } = await createGroup();
  const { cookie } = await join("Wei Jie");
  const first = await create("  Sketch  ", 3, "  Draw the layout  ");
  const second = await create("Check costs", 5);
  const third = await create("List supplies", 1);
  expect((await state()).tasks).toMatchObject([
    { id: first, position: 0, title: "Sketch", description: "Draw the layout", status: "open", effort: 3 },
    { id: second, position: 1, description: "" },
    { id: third, position: 2 },
  ]);
  await expectError(await request("POST", path + "/tasks", cookie, { title: "Not mine", effort: 1 }), 403, "leader_only");
  await expectError(await request("PATCH", taskPath(first), cookie, { position: 2 }), 403, "leader_only");
  await expectError(await request("DELETE", taskPath(first), cookie), 403, "leader_only");
  expect((await request("PATCH", taskPath(first), leader, { title: "  Plan  ", description: "  Revision  ", effort: 8, position: 2 })).status).toBe(200);
  expect((await state()).tasks).toMatchObject([
    { id: second, position: 0 }, { id: third, position: 1 },
    { id: first, position: 2, title: "Plan", description: "Revision", effort: 8 },
  ]);
  expect((await request("PATCH", taskPath(first), leader, { position: 0 })).status).toBe(200);
  expect((await request("DELETE", taskPath(second), leader)).status).toBe(200);
  expect((await state()).tasks).toMatchObject([{ id: first, position: 0 }, { id: third, position: 1 }]);
});

test("validates Task fields and caps a Group at 40 Tasks", async () => {
  const { path, leader, create, state } = await createGroup();
  for (const fields of [{ effort: 4 }, { effort: "3" }, { title: "  " }, { title: "x".repeat(81) }, { description: "x".repeat(301) }]) {
    await expectError(await request("POST", path + "/tasks", leader, { title: "Valid", effort: 3, ...fields }), 400, "invalid");
  }
  const task = await create("First");
  for (const patch of [{ effort: 4 }, { position: -1 }, { position: 1 }, { title: " " }, {}]) {
    await expectError(await request("PATCH", taskPath(task), leader, patch), 400, "invalid");
  }
  for (let i = 1; i < 39; i++) await create(`Task ${i}`);
  const results = await Promise.all(["Last A", "Last B"].map((title) =>
    request("POST", path + "/tasks", leader, { title, effort: 1 })));
  expect(results.map((res) => res.status).sort()).toEqual([201, 400]);
  await expectError(results.find((res) => res.status === 400)!, 400, "task_limit_reached");
  expect((await state()).tasks).toHaveLength(40);
});

test("Members can claim, finish, reopen and release only as allowed by status and holder", async () => {
  const { create, join, state } = await createGroup();
  const holder = await join("Wei Jie");
  const other = await join("Priya");
  const visitor = await devLogin(testApp, "Visitor");
  const id = await create("Stake out the beds");
  await expectError(await act(id, "claim"), 401, "sign_in_required");
  await expectError(await act(id, "claim", visitor), 403, "not_a_member");
  await expectError(await act(id, "release", holder.cookie), 409, "invalid_task_transition");
  expect((await act(id, "claim", holder.cookie)).status).toBe(200);
  await expectError(await act(id, "claim", other.cookie), 409, "task_already_claimed");
  for (const action of ["release", "finish"]) {
    await expectError(await act(id, action, other.cookie), 403, "not_task_holder");
  }
  await expectError(await act(id, "reopen", holder.cookie), 409, "invalid_task_transition");
  for (const evidenceUrl of ["ftp://example.com/work", "https://", "https://example.com/" + "x".repeat(500)]) {
    await expectError(await act(id, "finish", holder.cookie, { evidenceUrl }), 400, "invalid_evidence_url");
  }
  expect((await act(id, "finish", holder.cookie, { evidenceUrl: " https://example.com/work " })).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status: "done", holderMemberId: holder.memberId,
    doneAt: testApp.deps.now().toISOString(), evidenceUrl: "https://example.com/work" });
  await expectError(await act(id, "reopen", other.cookie), 403, "not_task_holder");
  await expectError(await act(id, "finish", holder.cookie), 409, "invalid_task_transition");
  expect((await act(id, "reopen", holder.cookie)).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status: "claimed", holderMemberId: holder.memberId, doneAt: null });
  // Finishing again from Undo keeps the original Evidence.
  expect((await act(id, "finish", holder.cookie)).status).toBe(200);
  expect((await state()).tasks[0]?.evidenceUrl).toBe("https://example.com/work");
  expect((await act(id, "reopen", holder.cookie)).status).toBe(200);
  expect((await act(id, "release", holder.cookie)).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status: "open", holderMemberId: null, doneAt: null, evidenceUrl: null });
  expect((await act(id, "claim", other.cookie)).status).toBe(200);
});

test.each([["accept", "claimed"], ["decline", "open"]] as const)("only the proposed holder can %s a proposal", async (action, status) => {
  const { id: groupId, join, state } = await createGroup();
  const holder = await join("Wei Jie");
  const other = await join("Priya");
  const { id } = testApp.db.query<{ id: number }, [string, number, string, string]>(
    `INSERT INTO tasks (group_id, position, title, effort, status, holder_member_id, created_at, updated_at)
     VALUES (?, 0, 'Measure the beds', 2, 'proposed', ?, ?, ?) RETURNING id`,
  ).get(groupId, holder.memberId, testApp.deps.now().toISOString(), testApp.deps.now().toISOString())!;
  await expectError(await act(id, action, other.cookie), 403, "not_task_holder");
  expect((await act(id, action, holder.cookie)).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status, holderMemberId: status === "open" ? null : holder.memberId });
  await expectError(await act(id, action, holder.cookie), 409, "invalid_task_transition");
});

test("the Group Leader can reassign any status to an eligible holder", async () => {
  const { create, join, leader, state, path } = await createGroup();
  const member = await join("Wei Jie");
  const outsider = await (await createGroup()).join("Visitor");
  const id = await create("Buy seeds");
  await expectError(await act(id, "assign", member.cookie, { status: "done", holderMemberId: member.memberId }), 403, "leader_only");
  for (const assignment of [
    { status: "done" }, { status: "claimed", holderMemberId: null }, { status: "open", holderMemberId: member.memberId },
    { status: "proposed", holderMemberId: outsider.memberId },
  ]) await expectError(await act(id, "assign", leader, assignment), 400, "invalid");
  for (const status of ["proposed", "claimed", "done"] as const) {
    expect((await act(id, "assign", leader, { status, holderMemberId: member.memberId })).status).toBe(200);
    expect((await state()).tasks[0]).toMatchObject({ status, holderMemberId: member.memberId,
      doneAt: status === "done" ? testApp.deps.now().toISOString() : null });
  }
  const doneAt = (await state()).tasks[0]?.doneAt;
  testApp.advanceMs(1000);
  expect((await act(id, "assign", leader, { status: "done", holderMemberId: member.memberId })).status).toBe(200);
  expect((await state()).tasks[0]?.doneAt).toBe(doneAt);
  expect((await act(id, "assign", leader, { status: "open" })).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status: "open", holderMemberId: null, doneAt: null, evidenceUrl: null });
  expect((await act(id, "claim", member.cookie)).status).toBe(200);
  expect((await request("DELETE", path + "/members/" + member.memberId, leader)).status).toBe(200);
  expect((await state()).tasks[0]).toMatchObject({ status: "open", holderMemberId: null, doneAt: null, evidenceUrl: null });
  await expectError(await act(id, "claim", member.cookie), 403, "not_a_member");
  await expectError(await act(id, "assign", leader, { status: "claimed", holderMemberId: member.memberId }), 400, "invalid");
});

test("two simultaneous Claims have one winner", async () => {
  const { create, join, state } = await createGroup();
  const members = [await join("Wei Jie"), await join("Priya")];
  const id = await create("Plant seeds");
  const results = await Promise.all(members.map(({ cookie }) => act(id, "claim", cookie)));
  expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  expect(await expectError(results.find((res) => res.status === 409)!, 409, "task_already_claimed")).toBe("Someone just claimed this.");
  const data = await state();
  expect(data.tasks[0]).toMatchObject({ status: "claimed", holderMemberId: members[results.findIndex((res) => res.ok)]!.memberId });
  expect(data.events.filter((event) => event.kind === "task_claimed")).toHaveLength(1);
});

test("group state and HTML show an accessible Effort breakdown and permitted Task controls", async () => {
  const { create, leader, join, page, state } = await createGroup();
  const member = await join("Wei Jie");
  const done = await create("Water the beds", 5);
  const claimed = await create("Check the irrigation", 3, "Inspect the pipes");
  const open = await create("Check the fence", 2);
  const proposed = await create("List tools", 8);
  expect((await act(done, "claim", member.cookie)).status).toBe(200);
  expect((await act(done, "finish", member.cookie)).status).toBe(200);
  expect((await act(claimed, "claim", member.cookie)).status).toBe(200);
  expect((await act(proposed, "assign", leader, { status: "proposed", holderMemberId: member.memberId })).status).toBe(200);
  const data = await state();
  expect(data.effort).toMatchObject({
    members: [
      { displayName: "Aisyah", colorIndex: 0, doneEffort: 0, claimedEffort: 0, totalEffort: 0 },
      { displayName: "Wei Jie", colorIndex: 1, doneEffort: 5, claimedEffort: 3, totalEffort: 8 },
    ],
    openEffort: 2, proposedEffort: 8, totalEffort: 18,
  });
  const response = await request("GET", page);
  expect(response.headers.get("Content-Security-Policy")).toContain("style-src 'self'");
  const html = await response.text();
  for (const text of [
    '<svg viewBox="0 0 100 20" preserveAspectRatio="none"', '<rect', 'effort-done', 'effort-claimed', 'effort-open',
    'Wei Jie: Done, 5 Effort points', '5 done · 3 claimed · 8 proposed · 8 committed points', 'Unclaimed Effort',
    '2 open points', 'Total: 18 Effort points', 'Held by Wei Jie', 'Inspect the pipes',
  ]) expect(html).toContain(text);
  expect(html).not.toMatch(/<script(?! src=)|\s(?:style|on\w+)=/i);
  expect(html).not.toContain('data-task-action=');
  expect(html).not.toContain('data-task-editor=');
  const own = await (await request("GET", page, member.cookie)).text();
  for (const action of ["claim", "accept", "decline", "release", "reopen"]) expect(own).toContain(`data-task-action="${action}"`);
  expect(own).toContain('data-task-form="finish"');
  expect(own).not.toContain('data-task-editor=');
  const leaderHtml = await (await request("GET", page, leader)).text();
  for (const edit of ["create", "edit", "assign"]) expect(leaderHtml).toContain(`data-task-editor="${edit}"`);
  expect(leaderHtml).not.toContain('data-task-action="release"');
  expect(leaderHtml).toContain('data-task-action="delete"');
  expect((await state(member.cookie)).tasks.find((task) => task.id === open)?.actions).toEqual(["claim"]);
});

test("the change log records Task before/after values, actor and the latest 20 events", async () => {
  const { id: groupId, leader, create, page, state } = await createGroup();
  const latestEvent = () => {
    const row = testApp.db.query<{ kind: string; memberId: number | null; taskId: number | null; detail: string }, { groupId: string }>(
      "SELECT kind, member_id AS memberId, task_id AS taskId, detail FROM events WHERE group_id = $groupId ORDER BY id DESC LIMIT 1",
    ).get({ groupId })!;
    return { ...row, detail: JSON.parse(row.detail) as Record<string, unknown> };
  };
  const actor = (await state(leader)).viewer.memberId;
  const id = await create("Prepare poster", 3);
  expect(latestEvent()).toMatchObject({ kind: "task_created", memberId: actor, taskId: id,
    detail: { before: null, after: { title: "Prepare poster", effort: 3, status: "open" } } });
  expect((await act(id, "claim", leader)).status).toBe(200);
  expect(latestEvent()).toMatchObject({ kind: "task_claimed", memberId: actor, taskId: id,
    detail: { before: { status: "open", holderMemberId: null }, after: { status: "claimed", holderMemberId: actor } } });
  expect((await request("PATCH", taskPath(id), leader, { effort: 5 })).status).toBe(200);
  expect(latestEvent()).toMatchObject({ kind: "task_updated", detail: { before: { effort: 3 }, after: { effort: 5 } } });
  expect((await request("DELETE", taskPath(id), leader)).status).toBe(200);
  expect(latestEvent()).toMatchObject({ kind: "task_deleted", taskId: null, memberId: actor,
    detail: { before: { title: "Prepare poster", effort: 5, status: "claimed" }, after: null } });
  const deletedHtml = await (await request("GET", page)).text();
  expect(deletedHtml).toContain("Aisyah deleted the Task “Prepare poster”.");
  for (let index = 1; index <= 21; index++) await create(`Log ${index}`);
  const { events } = await state();
  expect(events).toHaveLength(20);
  expect(events[0]?.message).toBe("Aisyah added the Task “Log 21”.");
  expect(events.at(-1)?.message).toBe("Aisyah added the Task “Log 2”.");
  const html = await (await request("GET", page)).text();
  expect(html.match(/data-local-time/g)).toHaveLength(20);
  expect(html).toContain("Aisyah added the Task “Log 21”.");
  expect(html).not.toContain("Aisyah added the Task “Log 1”.");

  // Public Group state omits raw event snapshots (superseded descriptions stay out of JSON).
  const secretDesc = "Superseded private note 98765";
  const createdRes = await request("POST", `/api/groups/${groupId}/tasks`, leader, { title: "Edit me", description: secretDesc, effort: 2 });
  const { id: createdId } = (await createdRes.json()) as { id: number };
  await request("PATCH", taskPath(createdId), leader, { description: "Clean description" });
  const publicStateText = await (await request("GET", `/api/groups/${groupId}/state`)).text();
  expect(publicStateText).not.toContain(secretDesc);
});
