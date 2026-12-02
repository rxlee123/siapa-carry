import { afterEach, beforeEach, expect, test } from "bun:test";
import type { GroupState } from "../src/groups/store.ts";
import { translator } from "../src/i18n.ts";
import { formatReceiptText, readReceipt, type Receipt } from "../src/receipt.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

let testApp: TestApp;
beforeEach(() => { testApp = createTestApp({ now: new Date("2026-12-04T10:00:00Z") }); });
afterEach(() => { testApp.close(); });

function request(method: string, path: string, cookie?: string, body?: unknown) {
  const headers = new Headers({ Origin: testApp.deps.config.publicOrigin });
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return testApp.app.request(path, { method, headers, body: JSON.stringify(body) });
}

async function createGroup() {
  const leader = await devLogin(testApp, "Aisyah");
  const created = await request("POST", "/api/groups", leader, { title: "Campus garden", dueDate: "2026-12-20" });
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const api = `/api/groups/${id}`;
  return {
    leader, api, page: `/g/${id}`,
    async join(name: string) {
      const cookie = await devLogin(testApp, name);
      const res = await request("POST", api + "/join", cookie, {});
      expect(res.status).toBe(200);
      return { cookie, ...(await res.json() as { memberId: number }) };
    },
    async create(title: string, effort: number) {
      const res = await request("POST", api + "/tasks", leader, { title, effort });
      expect(res.status).toBe(201);
      return `/api/tasks/${(await res.json() as { id: number }).id}`;
    },
    async state() {
      return await (await request("GET", api + "/state")).json() as GroupState;
    },
  };
}

test("finishing accepts optional trimmed HTTP(S) Evidence and rejects invalid links", async () => {
  const group = await createGroup();
  const task = await group.create("Literature review", 5);
  expect((await request("POST", task + "/claim", group.leader, {})).status).toBe(200);
  for (const evidenceUrl of [
    "javascript:alert(1)", "data:text/html,hello", "vbscript:hello", "file:///example", "ftp://example.com/work",
    "https://", "./work", "//example.com/work", "https://example.com/" + "x".repeat(481), 123,
  ]) {
    const res = await request("POST", task + "/finish", group.leader, { evidenceUrl });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "invalid_evidence_url" } });
  }
  const maxUrl = "https://example.com/" + "x".repeat(480);
  for (const [evidenceUrl, stored] of [
    [" http://example.com/work ", "http://example.com/work"], [` ${maxUrl} `, maxUrl], ["  ", null], [undefined, null],
  ] as const) {
    expect((await request("POST", task + "/finish", group.leader, { evidenceUrl })).status).toBe(200);
    expect((await group.state()).tasks[0]).toMatchObject({ status: "done", evidenceUrl: stored });
    expect((await request("POST", task + "/reopen", group.leader, {})).status).toBe(200);
  }
});

test("the holder or Group Leader can edit and clear Evidence on a finished Task", async () => {
  const group = await createGroup();
  const holder = await group.join("Wei Jie");
  const other = await group.join("Priya");
  const task = await group.create("Literature review", 5);
  const evidencePath = task + "/evidence";
  const original = "https://example.com/draft";
  const revised = "https://example.com/revision";
  const final = "https://example.com/final";
  const edit = (cookie: string, evidenceUrl: string) => request("PATCH", evidencePath, cookie, { evidenceUrl });
  const expectEditError = async (cookie: string, link: string, status: number, code: string) => {
    const res = await edit(cookie, link);
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ error: { code } });
  };

  expect((await request("POST", task + "/claim", holder.cookie, {})).status).toBe(200);
  await expectEditError(holder.cookie, original, 409, "invalid_task_transition");
  expect((await request("POST", task + "/finish", holder.cookie, { evidenceUrl: original })).status).toBe(200);
  await expectEditError(other.cookie, revised, 403, "not_task_holder");
  await expectEditError(holder.cookie, "data:text/html,hello", 400, "invalid_evidence_url");
  expect((await edit(holder.cookie, ` ${revised} `)).status).toBe(200);
  expect((await group.state()).tasks[0]).toMatchObject({ evidenceUrl: revised });
  expect((await edit(group.leader, final)).status).toBe(200);

  const publicHtml = await (await request("GET", group.page)).text();
  expect(publicHtml).toContain(`<a href="${final}" target="_blank" rel="noopener noreferrer nofollow ugc">Evidence link</a>`);
  expect(publicHtml).toContain("self-reported");
  expect(publicHtml).not.toContain('data-task-form="evidence"');
  const holderHtml = await (await request("GET", group.page, holder.cookie)).text();
  expect(holderHtml).toContain('data-task-form="evidence"');
  expect(holderHtml).toContain(`name="evidenceUrl" value="${final}"`);

  expect((await edit(holder.cookie, "")).status).toBe(200);
  const state = await group.state();
  expect(state.tasks[0]).toMatchObject({ status: "done", evidenceUrl: null, doneAt: "2026-12-04T10:00:00.000Z" });
  expect(state.events[0]).toMatchObject({
    kind: "task_evidence_updated", memberId: holder.memberId,
    detail: { before: { hasEvidence: true }, after: { hasEvidence: false } },
  });
  for (const link of [original, revised, final]) expect(JSON.stringify(state.events)).not.toContain(link);
  expect((await edit(holder.cookie, original)).status).toBe(200);
  expect((await group.state()).tasks[0]).toMatchObject({ status: "done", evidenceUrl: original });
});

async function groupWithTasks() {
  const group = await createGroup();
  const weiJie = await group.join("Wei Jie");
  const priya = await group.join("Priya");
  const review = await group.create("Literature review", 5);
  const outline = await group.create("Outline slides", 1);
  const conclusion = await group.create("Write conclusion", 2);
  await group.create("Check citations", 3);
  const rehearsal = await group.create("Rehearse", 1);
  const action = async (task: string, action: string, cookie: string, body = {}) => {
    expect((await request("POST", `${task}/${action}`, cookie, body)).status).toBe(200);
  };
  await action(review, "claim", group.leader);
  await action(review, "finish", group.leader, { evidenceUrl: "https://example.com/review" });
  await action(outline, "claim", weiJie.cookie);
  await action(outline, "finish", weiJie.cookie);
  await action(conclusion, "claim", group.leader);
  await action(rehearsal, "assign", group.leader, { status: "proposed", holderMemberId: priya.memberId });
  testApp.setNow(new Date("2026-12-06T12:30:00Z"));
  return { ...group, weiJie, priya };
}

test("formats a fixed Receipt as plain text with one line per Task, shares and unclaimed Tasks last", () => {
  const receipt: Receipt = {
    group: { id: "AAAAAAAAAAAAAAAAAAAAAA", title: "Campus garden", dueDate: "2026-12-20", isSample: false },
    generatedAt: "2026-12-06T12:30:00.000Z", totalEffort: 12,
    members: [
      {
        id: 1, displayName: "Aisyah", role: "leader", doneEffort: 5, claimedEffort: 2, totalEffort: 7, sharePercent: 58,
        doneTasks: [{ id: 1, title: "Literature review", effort: 5, doneAt: "2026-12-04T10:00:00.000Z", evidenceUrl: "https://example.com/review" }],
        claimedTasks: [{ id: 3, title: "Write conclusion", effort: 2 }],
      },
      {
        id: 2, displayName: "Wei Jie", role: "member", doneEffort: 1, claimedEffort: 0, totalEffort: 1, sharePercent: 8,
        doneTasks: [{ id: 2, title: "Outline slides", effort: 1, doneAt: "2026-12-04T10:00:00.000Z", evidenceUrl: null }],
        claimedTasks: [],
      },
      {
        id: 3, displayName: "Priya", role: "member", doneEffort: 0, claimedEffort: 0, totalEffort: 0, sharePercent: 0,
        doneTasks: [], claimedTasks: [],
      },
    ],
    unclaimedTasks: [
      { id: 4, title: "Check citations", effort: 3, status: "open" },
      { id: 5, title: "Rehearse", effort: 1, status: "proposed" },
    ],
  };
  expect(formatReceiptText(receipt, translator("en"), "en").split("\n")).toEqual([
    "Campus garden",
    "Due date: 20 Dec 2026",
    "Generated: 6 Dec 2026",
    "Self-reported by Members in Siapa Carry?",
    "Total: 12 Effort points",
    "",
    "Aisyah: Literature review (5 pts), done 4 Dec, evidence: https://example.com/review",
    "Aisyah: Write conclusion (2 pts), claimed",
    "Aisyah: 7 pts total (58% of Group Effort)",
    "",
    "Wei Jie: Outline slides (1 pts), done 4 Dec",
    "Wei Jie: 1 pts total (8% of Group Effort)",
    "",
    "Priya: 0 pts total (0% of Group Effort)",
    "",
    "Unclaimed Tasks",
    "Check citations (3 pts), Open",
    "Rehearse (1 pts), Proposed",
  ]);
});

test("the public Receipt shows Member work and share with unclaimed Tasks last", async () => {
  const group = await groupWithTasks();
  const { id } = (await group.state()).group;
  const receipt = readReceipt(testApp.db, id, testApp.deps.now(), translator("en"));
  expect(receipt.totalEffort).toBe(12);
  expect(receipt.members.map(({ displayName, doneEffort, claimedEffort, totalEffort, sharePercent }) =>
    [displayName, doneEffort, claimedEffort, totalEffort, sharePercent])).toEqual([
    ["Aisyah", 5, 2, 7, 58], ["Wei Jie", 1, 0, 1, 8], ["Priya", 0, 0, 0, 0],
  ]);
  const response = await request("GET", group.page + "/receipt");
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
  const html = await response.text();
  for (const text of [
    "Campus garden", "Due date: 20 Dec 2026", "Generated: 6 Dec 2026",
    "Self-reported by Members in Siapa Carry?", "Aisyah", "Wei Jie", "Priya", "Group Leader",
    "Literature review", "5 Effort points", "Done 4 Dec", "self-reported", "Write conclusion", "Claimed",
    "7 Effort points total · 58% of Group Effort", "Total: 12 Effort points", "Outline slides",
    "Unclaimed Tasks", "Check citations", "Rehearse", "Copy as text", "Print / Save as PDF", "Back to Group",
  ]) expect(html).toContain(text);
  expect(html).toContain('<a href="https://example.com/review" target="_blank" rel="noopener noreferrer nofollow ugc">Evidence link</a>');
  expect(html.indexOf("Unclaimed Tasks")).toBeGreaterThan(html.indexOf("Outline slides"));
  expect(html.indexOf("Check citations")).toBeGreaterThan(html.indexOf("Unclaimed Tasks"));
  expect(html).not.toMatch(/<script(?! src=)|\s(?:style|on\w+)=/i);
  expect(await (await request("GET", group.page)).text()).toContain(`href="${group.page}/receipt">View Receipt</a>`);
});

test("a Receipt for a Group with no Tasks shows zero share", async () => {
  const group = await createGroup();
  const response = await request("GET", group.page + "/receipt");
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain("0 Effort points total · 0% of Group Effort");
  expect(html).toContain("No unclaimed Tasks.");
  expect(html).not.toContain("NaN");
});

test("invalid, nonexistent and deleted Groups return the same Receipt 404", async () => {
  const group = await createGroup();
  expect((await request("DELETE", group.api, group.leader, { confirmTitle: "Campus garden" })).status).toBe(200);
  const responses = await Promise.all([
    "/g/invalid/receipt", "/g/AAAAAAAAAAAAAAAAAAAAAA/receipt", group.page + "/receipt",
  ].map((path) => request("GET", path)));
  expect(responses.map((res) => res.status)).toEqual([404, 404, 404]);
  const bodies = await Promise.all(responses.map((res) => res.text()));
  expect(new Set(bodies).size).toBe(1);
});

test("the Receipt retains finished Tasks after a Member's account is deleted", async () => {
  const group = await groupWithTasks();
  expect((await request("DELETE", "/api/me", group.weiJie.cookie)).status).toBe(200);
  const response = await request("GET", group.page + "/receipt");
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain("Former member");
  expect(html).toContain("Outline slides");
  expect(html).not.toContain("Wei Jie");
});

test("the Receipt includes a removed Member who still holds a Task", async () => {
  const group = await groupWithTasks();
  // Set up a historical Member whose Task still points to them.
  testApp.db.query("UPDATE members SET removed_at = ? WHERE id IN (?, ?)")
    .run(testApp.deps.now().toISOString(), group.weiJie.memberId, group.priya.memberId);
  const { id } = (await group.state()).group;
  const { members } = readReceipt(testApp.db, id, testApp.deps.now(), translator("en"));
  expect(members.map(({ displayName }) => displayName)).toEqual(["Aisyah", "Wei Jie", "Priya"]);
  expect(members[1]?.doneTasks).toMatchObject([{ title: "Outline slides", effort: 1 }]);
});

test("Members can upload an Evidence file, serve it safely, and filter Tasks by Member", async () => {
  const group = await createGroup();
  const wei = await group.join("Wei Jie");
  const taskPath = await group.create("Draft slides", 3);
  expect((await request("POST", `${taskPath}/claim`, wei.cookie, {})).status).toBe(200);

  // Reject HTML uploads to prevent stored XSS.
  const badForm = new FormData();
  badForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const badUpload = await testApp.app.request(`${taskPath}/evidence-file`, {
    method: "POST",
    headers: { Cookie: wei.cookie, Origin: testApp.deps.config.publicOrigin },
    body: badForm,
  });
  expect(badUpload.status).toBe(400);

  // Upload a valid PDF as Evidence while finishing the Task.
  const pdfBytes = new Uint8Array(await Bun.file(import.meta.dir + "/fixtures/brief.pdf").arrayBuffer());
  const form = new FormData();
  form.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "slides-proof.pdf");
  const uploaded = await testApp.app.request(`${taskPath}/evidence-file`, {
    method: "POST",
    headers: { Cookie: wei.cookie, Origin: testApp.deps.config.publicOrigin },
    body: form,
  });
  expect(uploaded.status).toBe(201);
  const { url, filename } = await uploaded.json() as { url: string; filename: string };
  expect(filename).toBe("slides-proof.pdf");
  expect(url).toMatch(/\/evidence\/[A-Za-z0-9_-]{16,64}$/);

  expect((await request("POST", `${taskPath}/finish`, wei.cookie, { evidenceUrl: url })).status).toBe(200);

  // Publicly accessible by token with sandbox CSP and nosniff (works for Lecturers & Receipts).
  const evidencePath = new URL(url).pathname;
  const served = await testApp.app.request(evidencePath);
  expect(served.status).toBe(200);
  expect(served.headers.get("Content-Type")).toBe("application/pdf");
  expect(served.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(served.headers.get("Content-Disposition")).toContain('filename="slides-proof.pdf"');
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(pdfBytes);

  // Group page renders the Member filter and file upload input under strict CSP.
  const groupHtml = await (await request("GET", group.page, wei.cookie)).text();
  expect(groupHtml).toContain("data-task-filter");
  expect(groupHtml).toContain("Filter by Member");
  expect(groupHtml).toContain('name="evidenceFile"');
  expect(groupHtml).not.toMatch(/<script(?! src=)|\s(?:style|on\w+)=/i);

  // Clearing Evidence removes the stored file from SQLite.
  expect((await request("PATCH", `${taskPath}/evidence`, wei.cookie, { evidenceUrl: "" })).status).toBe(200);
  expect((await testApp.app.request(evidencePath)).status).toBe(404);
});
