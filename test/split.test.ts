import { expect, test } from "bun:test";
import type { GroupState } from "../src/groups/store.ts";
import { split, type SplitMember, type SplitResult, type SplitTask } from "../src/split.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

const member = (id: number, committedEffort = 0, committedCount = 0, day = "02"): SplitMember =>
  ({ id, joinedAt: `2026-12-${day}T10:00:00.000Z`, committedEffort, committedCount });
const task = (id: number, effort: number, position = id): SplitTask => ({ id, effort, position });

function expectBalanced(projected: number[], tasks: readonly SplitTask[]) {
  expect(Math.max(...projected) - Math.min(...projected)).toBeLessThanOrEqual(Math.max(...tasks.map((task) => task.effort)));
}

const splitCases: {
  name: string;
  members: SplitMember[];
  tasks: SplitTask[];
  proposals: [taskId: number, memberId: number][];
  totals: [memberId: number, committedEffort: number, proposedEffort: number, projectedTotal: number][];
  overloadedMemberId?: number;
}[] = [
  {
    name: "all-open Tasks with equal Effort, ordered by position then ID",
    members: [member(1), member(2)],
    tasks: [task(2, 2, 6), task(3, 2, 0), task(1, 2, 6)],
    proposals: [[3, 1], [1, 2], [2, 1]],
    totals: [[1, 0, 4, 4], [2, 0, 2, 2]],
  },
  {
    name: "all-open Tasks with unequal Effort, largest first",
    members: [member(1), member(2), member(3)],
    tasks: [task(1, 2), task(2, 8), task(3, 3), task(4, 5), task(5, 3), task(6, 1)],
    proposals: [[2, 1], [4, 2], [3, 3], [5, 3], [1, 2], [6, 3]],
    totals: [[1, 0, 8, 8], [2, 0, 7, 7], [3, 0, 7, 7]],
  },
  {
    name: "one Member with a large existing Claim",
    members: [member(1, 8, 1), member(2), member(3)],
    tasks: [task(1, 3), task(2, 2), task(3, 2)],
    proposals: [[1, 2], [2, 3], [3, 3]],
    totals: [[1, 8, 0, 8], [2, 0, 3, 3], [3, 0, 4, 4]],
    overloadedMemberId: 1,
  },
  {
    name: "more Members than Tasks, with earlier join time then ID breaking ties",
    members: [member(1, 0, 0, "03"), member(4), member(2), member(3)],
    tasks: [task(1, 5), task(2, 3)],
    proposals: [[1, 2], [2, 3]],
    totals: [[1, 0, 0, 0], [4, 0, 0, 0], [2, 0, 5, 5], [3, 0, 3, 3]],
  },
  {
    name: "equal committed Effort, with fewer Tasks taking precedence over earlier join time",
    members: [member(1, 3, 2), member(2, 3, 1, "03"), member(3, 3, 2)],
    tasks: [task(1, 1)],
    proposals: [[1, 2]],
    totals: [[1, 3, 0, 3], [2, 3, 1, 4], [3, 3, 0, 3]],
  },
  {
    name: "a declined Task re-entering the Split alongside reset proposals",
    members: [member(1, 5, 1), member(2), member(3)],
    // An accepted 5-point Task is now a Claim; the declined and still-pending Tasks are all open again.
    tasks: [task(3, 3), task(2, 5), task(4, 2), task(5, 1)],
    proposals: [[2, 2], [3, 3], [4, 3], [5, 1]],
    totals: [[1, 5, 1, 6], [2, 0, 5, 5], [3, 0, 5, 5]],
  },
  {
    name: "equal running Effort, counting proposed Tasks when breaking ties",
    members: [member(1, 1, 1), member(2, 0, 0, "03")],
    tasks: [task(1, 3), task(2, 2), task(3, 1), task(4, 1), task(5, 1)],
    proposals: [[1, 2], [2, 1], [3, 2], [4, 1], [5, 2]],
    totals: [[1, 1, 3, 4], [2, 0, 5, 5]],
  },
];

test.each(splitCases)("Split: $name", ({ members, tasks, proposals, totals, overloadedMemberId }) => {
  const result = split(members, tasks);
  expect(result).toEqual({
    proposals: proposals.map(([taskId, memberId]) => ({ taskId, memberId })),
    totals: totals.map(([memberId, committedEffort, proposedEffort, projectedTotal]) =>
      ({ memberId, committedEffort, proposedEffort, projectedTotal })),
  });
  const comparable = result.totals.filter((total) => total.memberId !== overloadedMemberId);
  expectBalanced(comparable.map((total) => total.projectedTotal), tasks);
});

test("repeated Splits are deterministic and leave both input arrays unchanged", () => {
  const members = Object.freeze([Object.freeze(member(3)), Object.freeze(member(2)), Object.freeze(member(1))]);
  const tasks = Object.freeze([Object.freeze(task(2, 1)), Object.freeze(task(1, 5)), Object.freeze(task(3, 1))]);
  const first = split(members, tasks);
  for (let i = 0; i < 10; i++) expect(split(members, tasks)).toEqual(first);
  expectBalanced(first.totals.map((total) => total.projectedTotal), tasks);
});

async function createGroup(app: TestApp) {
  const leader = await devLogin(app, "Aisyah");
  function request(path: string, cookie?: string, method = "GET", body?: object) {
    const headers = new Headers({ Origin: app.deps.config.publicOrigin });
    if (cookie) headers.set("Cookie", cookie);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    return app.app.request(path, { method, headers, body: JSON.stringify(body) });
  }
  const response = await request("/api/groups", leader, "POST", { title: "Campus garden", dueDate: "2026-12-20" });
  expect(response.status).toBe(201);
  const { id } = await response.json() as { id: string };
  const path = `/api/groups/${id}`;
  return {
    leader,
    run: (cookie?: string, groupId = id) => request(`/api/groups/${groupId}/split`, cookie, "POST", {}),
    page: (cookie?: string) => request(`/g/${id}`, cookie),
    state: async (cookie?: string) => {
      const response = await request(path + "/state", cookie);
      expect(response.status).toBe(200);
      return await response.json() as GroupState;
    },
    join: async (name: string) => {
      const cookie = await devLogin(app, name);
      const response = await request(path + "/join", cookie, "POST", {});
      expect(response.status).toBe(200);
      const { memberId } = await response.json() as { memberId: number };
      return { cookie, memberId };
    },
    create: async (title: string, effort: number) => {
      const response = await request(path + "/tasks", leader, "POST", { title, effort });
      expect(response.status).toBe(201);
      return (await response.json() as { id: number }).id;
    },
    act: async (id: number, action: string, cookie: string, body = {}) => {
      expect((await request(`/api/tasks/${id}/${action}`, cookie, "POST", body)).status).toBe(200);
    },
    remove: async (memberId: number) => {
      expect((await request(`${path}/members/${memberId}`, leader, "DELETE")).status).toBe(200);
    },
  };
}

async function readSplit(response: Response) {
  expect(response.status).toBe(200);
  return await response.json() as SplitResult & { state: GroupState };
}

test("the Group Leader proposes open Tasks with one Split event", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const priya = await group.join("Priya");
  const checks = await group.create("Check soil", 5);
  const water = await group.create("Water beds", 8);
  const supplies = await group.create("List supplies", 2);
  const { proposals, totals, state } = await readSplit(await group.run(group.leader));
  const leaderId = state.viewer.memberId!;
  expect(proposals).toEqual([
    { taskId: water, memberId: leaderId }, { taskId: checks, memberId: wei.memberId }, { taskId: supplies, memberId: priya.memberId },
  ]);
  expect(totals).toEqual([
    { memberId: leaderId, committedEffort: 0, proposedEffort: 8, projectedTotal: 8 },
    { memberId: wei.memberId, committedEffort: 0, proposedEffort: 5, projectedTotal: 5 },
    { memberId: priya.memberId, committedEffort: 0, proposedEffort: 2, projectedTotal: 2 },
  ]);
  expect(state.tasks).toMatchObject([
    { id: checks, status: "proposed", holderMemberId: wei.memberId },
    { id: water, status: "proposed", holderMemberId: leaderId },
    { id: supplies, status: "proposed", holderMemberId: priya.memberId },
  ]);
  const fresh = await group.state(group.leader);
  expect(fresh).toEqual(state);
  expect(fresh.events.filter((event) => event.kind === "split")).toMatchObject([
    { memberId: leaderId, taskId: null, detail: { proposedCount: 3, totals }, message: "Aisyah suggested a Split." },
  ]);
  expect(fresh.events).toHaveLength(7); // Group creation, two joins, three Task creations and one Split.
});

test("the Group page shows projected Effort and only prompts the proposed holder to accept or decline", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const water = await group.create("Water beds", 8);
  const checks = await group.create("Check soil", 5);
  const leaderBefore = await (await group.page(group.leader)).text();
  expect(leaderBefore).toContain("Suggest a fair split");
  expect(leaderBefore).not.toContain("Projected totals:");

  const { state } = await readSplit(await group.run(group.leader));
  const summary = "Projected totals: Aisyah 8 · Wei Jie 5";
  expect(state.splitSummary).toBe(summary);
  expect(state.effort.members.map((member) => member.proposedEffort)).toEqual([8, 5]);
  const visitor = await group.page();
  expect(visitor.headers.get("Content-Security-Policy")).toContain("style-src 'self'");
  const html = await visitor.text();
  for (const text of [summary, "5 proposed", "effort-open"]) {
    expect(html).toContain(text);
  }
  // Only claimed/done Tasks count as Member points on the Effort bar; proposed Tasks stay unclaimed until accepted.
  expect(html).not.toContain("effort-color-1 effort-proposed");
  expect(html).not.toMatch(/<script(?! src=)|\s(?:style|on\w+)=/i);
  expect(html).not.toContain("Suggest a fair split");
  expect(html).not.toContain("Proposed to you");

  const own = await (await group.page(wei.cookie)).text();
  const row = own.match(new RegExp(`<li[^>]*data-task-id="${checks}"[^>]*>.*?</li>`, "s"))?.[0];
  expect(row).toBeDefined();
  expect(row).toContain("Proposed to you");
  expect(row).toContain('data-task-action="accept"');
  expect(row).toContain('data-task-action="decline"');
  expect(own).not.toContain("Suggest a fair split");
  expect((await group.state(wei.cookie)).tasks.find((task) => task.id === checks)?.statusLabel).toBe("Proposed to you");

  await group.act(checks, "accept", wei.cookie);
  expect((await group.state()).splitSummary).toBe(summary);
  await group.act(water, "decline", group.leader);
  expect((await group.state()).splitSummary).toBeNull();
});

test("running the Split again reconsiders pending and declined proposals but keeps claimed and done Tasks", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const claimed = await group.create("Buy seeds", 3);
  const done = await group.create("Mark paths", 3);
  await group.act(claimed, "claim", group.leader);
  await group.act(done, "claim", wei.cookie);
  await group.act(done, "finish", wei.cookie, { evidenceUrl: "https://example.com/paths" });
  const water = await group.create("Water beds", 5);
  const soil = await group.create("Check soil", 3);
  const supplies = await group.create("List supplies", 2);
  const signs = await group.create("Put up signs", 1);

  const first = await readSplit(await group.run(group.leader));
  const leaderId = first.state.viewer.memberId!;
  expect(first.proposals).toEqual([
    { taskId: water, memberId: leaderId }, { taskId: soil, memberId: wei.memberId },
    { taskId: supplies, memberId: wei.memberId }, { taskId: signs, memberId: leaderId },
  ]);
  expectBalanced(first.totals.map((total) => total.projectedTotal), [task(water, 5), task(soil, 3), task(supplies, 2), task(signs, 1)]);

  app.advanceMs(1000);
  // A second Split works even when all unclaimed Tasks are already proposed.
  const repeated = await readSplit(await group.run(group.leader));
  expect(repeated.proposals).toEqual(first.proposals);
  expect(repeated.state.tasks.find((task) => task.id === water)?.updatedAt).toBe(app.deps.now().toISOString());
  await group.act(signs, "accept", group.leader);
  await group.act(supplies, "decline", wei.cookie);
  const before = await group.state(group.leader);
  expect(before.tasks.find((task) => task.id === supplies)).toMatchObject({ status: "open", holderMemberId: null });

  app.advanceMs(1000);
  const rerun = await readSplit(await group.run(group.leader));
  expect(rerun.proposals).toEqual([
    { taskId: water, memberId: wei.memberId }, { taskId: soil, memberId: leaderId }, { taskId: supplies, memberId: leaderId },
  ]);
  expect(rerun.totals).toEqual([
    { memberId: leaderId, committedEffort: 4, proposedEffort: 5, projectedTotal: 9 },
    { memberId: wei.memberId, committedEffort: 3, proposedEffort: 5, projectedTotal: 8 },
  ]);
  expectBalanced(rerun.totals.map((total) => total.projectedTotal), [task(water, 5), task(soil, 3), task(supplies, 2)]);
  for (const id of [claimed, done, signs]) {
    expect(rerun.state.tasks.find((task) => task.id === id)).toEqual(before.tasks.find((task) => task.id === id));
  }
  expect(rerun.state.events.filter((event) => event.kind === "split")).toHaveLength(3);
});

async function expectError(response: Response, status: number, code: string, message: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code, message } });
}

test("only the signed-in Group Leader can run a Split and invalid or missing Groups return the same 404", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  await group.create("Water beds", 5);
  const before = await group.state();
  await expectError(await group.run(), 401, "sign_in_required", "Sign in to continue.");
  await expectError(await group.run(wei.cookie), 403, "leader_only", "Only the Group Leader can do that.");
  for (const id of ["invalid", "x".repeat(22)]) {
    await expectError(await group.run(group.leader, id), 404, "not_found", "We couldn't find that page.");
  }
  expect(await group.state()).toEqual(before);
});

test("a Split requires two active Members and leaves Tasks untouched if a Member was removed", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const water = await group.create("Water beds", 5);
  await group.remove(wei.memberId);
  const leaderId = (await group.state(group.leader)).viewer.memberId!;
  await group.act(water, "assign", group.leader, { status: "proposed", holderMemberId: leaderId });
  const before = await group.state();
  app.advanceMs(1000);
  await expectError(await group.run(group.leader), 400, "split_needs_members", "At least two Members are needed for a Split.");
  expect(await group.state()).toEqual(before);
});

test("a Split with no unclaimed Tasks leaves claimed and done Tasks and the change log untouched", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const claimed = await group.create("Buy seeds", 3);
  const done = await group.create("Mark paths", 3);
  await group.act(claimed, "claim", group.leader);
  await group.act(done, "claim", wei.cookie);
  await group.act(done, "finish", wei.cookie);
  const before = await group.state();
  app.advanceMs(1000);
  await expectError(await group.run(group.leader), 400, "split_no_open_tasks", "There are no open Tasks to split.");
  expect(await group.state()).toEqual(before);
});

test("a Split skips Former members whose accounts were deleted", async () => {
  using app = testApp();
  const group = await createGroup(app);
  const wei = await group.join("Wei Jie");
  const priya = await group.join("Priya");
  await group.create("Draft report", 5);
  await group.create("Make slides", 3);
  await group.create("Proofread", 2);

  const deleted = await app.app.request("/api/me", {
    method: "DELETE",
    headers: { Cookie: priya.cookie, Origin: app.deps.config.publicOrigin },
  });
  expect(deleted.status).toBe(200);

  const res = await group.run(group.leader);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { proposals: { taskId: number; memberId: number }[] };
  const proposedHolders = new Set(body.proposals.map((p) => p.memberId));
  expect(proposedHolders.has(priya.memberId)).toBe(false);
  expect(proposedHolders.has(wei.memberId)).toBe(true);
});

function testApp() {
  const app = createTestApp();
  return { ...app, [Symbol.dispose]: app.close };
}
