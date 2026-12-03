import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import JSZip from "jszip";
import { GROUP_ID_PATTERN, randomToken } from "../src/ids.ts";
import type { GroupState } from "../src/groups/store.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

const FIXTURES = import.meta.dir + "/fixtures/";
const EXTRACT = "/api/briefs/extract";
const GROUPS = "/api/groups";
const GROUP = { title: "Campus garden", dueDate: "2026-12-20", brief: "Draw a plan.\nList materials." };
let testApp: TestApp;

beforeEach(() => { testApp = createTestApp({ env: { TRUST_PROXY: "1" } }); });
afterEach(() => { testApp.close(); });

function get(path: string, cookie?: string, accept?: string) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (accept) headers.set("Accept", accept);
  return testApp.app.request(path, { headers });
}

function json(method: string, path: string, cookie?: string, body: unknown = {}) {
  const headers = new Headers({ "Content-Type": "application/json", Origin: testApp.deps.config.publicOrigin });
  if (cookie) headers.set("Cookie", cookie);
  return testApp.app.request(path, { method, headers, body: JSON.stringify(body) });
}

function fixture(name: string, type: string) {
  return Bun.file(FIXTURES + name, { type });
}

function upload(blob: Blob, name: string, cookie?: string, ip = "192.0.2.1") {
  const form = new FormData();
  form.append("file", blob, name);
  const headers = new Headers({ "X-Forwarded-For": ip });
  if (cookie) headers.set("Cookie", cookie);
  return testApp.app.request(EXTRACT, { method: "POST", headers, body: form });
}

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const { error } = await res.json() as { error: { code: string; message: string } };
  expect(error.code).toBe(code);
  expect(error.message).toBeTruthy();
  return error.message;
}

async function createGroup() {
  const leader = await devLogin(testApp, "Aisyah");
  const res = await json("POST", GROUPS, leader, { ...GROUP, title: "  " + GROUP.title + "  " });
  expect(res.status).toBe(201);
  const { id } = await res.json() as { id: string };
  expect(id).toMatch(GROUP_ID_PATTERN);
  const page = "/g/" + id;
  expect(res.headers.get("Location")).toBe(page);
  return { id, leader, page, path: GROUPS + "/" + id };
}

async function state(path: string, cookie?: string) {
  const res = await get(path + "/state", cookie);
  expect(res.status).toBe(200);
  return await res.json() as GroupState;
}

async function join(path: string, cookie: string) {
  const res = await json("POST", path + "/join", cookie);
  expect(res.status).toBe(200);
  return (await res.json() as { memberId: number }).memberId;
}

describe("Brief uploads", () => {
  test("require an account, multipart, and exactly one file", async () => {
    const pdf = fixture("brief.pdf", "application/pdf");
    await expectError(await upload(pdf, "brief.pdf"), 401, "sign_in_required");
    const cookie = await devLogin(testApp);
    await expectError(await json("POST", EXTRACT, cookie), 415, "bad_content_type");
    const form = new FormData();
    const send = () => testApp.app.request(EXTRACT, { method: "POST", headers: { Cookie: cookie }, body: form });
    await expectError(await send(), 400, "invalid_upload");
    form.append("file", pdf, "brief.pdf");
    form.append("file", pdf, "another.pdf");
    await expectError(await send(), 400, "invalid_upload");
  });

  test("rejects a file one byte over 10 MB before extraction", async () => {
    const cookie = await devLogin(testApp);
    const limit = 10 * 1024 * 1024;
    const bytes = new Uint8Array(limit + 1);
    await expectError(await upload(new Blob([bytes]), "brief.pdf", cookie), 413, "payload_too_large");
    await expectError(await upload(new Blob([bytes.subarray(0, limit)]), "brief.pdf", cookie), 400, "unsupported_file_type");
  });

  test("checks the extension, magic bytes, and the archive contents", async () => {
    const cookie = await devLogin(testApp);
    const pdf = fixture("brief.pdf", "application/pdf");
    const zip = new JSZip();
    zip.file("readme.txt", "word/document.xml is not an entry in this ZIP");
    const wrongZip = new Blob([await zip.generateAsync({ type: "uint8array" })]);
    for (const [blob, name] of [
      [new Blob(["Not a PDF"], { type: "application/pdf" }), "fake.pdf"],
      [new Blob(["Not a DOCX"]), "fake.docx"],
      [new Blob(["%PDF-1.7\nIncomplete document"]), "malformed.pdf"],
      [wrongZip, "fake.docx"],
      [pdf, "brief.docx"],
      [pdf, "brief.txt"],
    ] as const) {
      await expectError(await upload(blob, name, cookie), 400, "unsupported_file_type");
    }
  });

  test("extracts text from PDF and DOCX without using AI", async () => {
    const cookie = await devLogin(testApp);
    const pdf = await upload(fixture("brief.pdf", "application/pdf"), "brief.PDF", cookie);
    expect(pdf.status).toBe(200);
    expect(await pdf.json()).toEqual({ text: "Plan a campus garden.", truncated: false });
    const docx = await upload(fixture("brief.docx", "application/octet-stream"), "brief.docx", cookie);
    expect(docx.status).toBe(200);
    expect(await docx.json()).toEqual({ text: "Design a campus map.", truncated: false });
    expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
  });

  test("truncates the normalized text at 20,000 characters", async () => {
    const cookie = await devLogin(testApp);
    const zip = await JSZip.loadAsync(await fixture("brief.docx", "application/octet-stream").arrayBuffer());
    const doc = await zip.file("word/document.xml")!.async("string");
    const text = "a".repeat(20_000);
    zip.file("word/document.xml", doc.replace("Design a campus map.", text + " and more"));
    const res = await upload(new Blob([await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })]), "long.docx", cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text, truncated: true });
  });

  test("limits uploads by IP", async () => {
    const cookie = await devLogin(testApp);
    const noPdf = new Blob(["Not a PDF"]);
    for (let i = 0; i < 10; i++) {
      expect((await upload(noPdf, "brief.pdf", cookie)).status).toBe(400);
    }
    await expectError(await upload(noPdf, "brief.pdf", cookie), 429, "rate_limited");
    await expectError(await upload(noPdf, "brief.pdf", cookie, "192.0.2.2"), 400, "unsupported_file_type");
  });
});

describe("Groups", () => {
  test("/new and Group creation require sign-in and validate the Group fields", async () => {
    const redirect = await get("/new");
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get("Location")).toBe("/login?next=%2Fnew");
    await expectError(await json("POST", GROUPS, undefined, GROUP), 401, "sign_in_required");
    const cookie = await devLogin(testApp);
    const page = await get("/new", cookie);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('type="date" name="dueDate"');
    expect(html).toContain('name="brief" rows="8" maxlength="20000"');
    expect(html).toContain("Upload PDF, Word, photo, or scan");
    for (const invalid of [
      { title: "   " }, { title: "x".repeat(81) }, { brief: "x".repeat(20_001) },
      { dueDate: "2026-02-29" }, { dueDate: "2026-2-02" }, { dueDate: "" },
    ]) {
      await expectError(await json("POST", GROUPS, cookie, { ...GROUP, ...invalid }), 400, "invalid");
    }
    expect(testApp.db.query("SELECT id FROM groups").all()).toEqual([]);
    const valid = await json("POST", GROUPS, cookie, { title: "x".repeat(80), dueDate: "2028-02-29", brief: "x".repeat(20_000) });
    expect(valid.status).toBe(201);
  });

  test("public page and state reflect the visitor's membership and leadership", async () => {
    const { id, page, path, leader } = await createGroup();
    const visitor = await devLogin(testApp, "Priya");
    const publicPage = await get(page);
    expect(publicPage.status).toBe(200);
    const html = await publicPage.text();
    for (const text of [GROUP.title, GROUP.dueDate, GROUP.brief, "Group Leader", "Aisyah", "Copy Group link", "No Tasks yet.", "Change log", "Aisyah created the Group.", "Sign in to join", 'href="/login?next=' + page + '"']) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/<script(?! src=)|\s(?:style|onclick|onsubmit)=/);
    expect(html).not.toContain("Edit Group");
    expect(html).not.toContain("Join this Group");
    const publicState = await state(path);
    expect(publicState.group).toEqual({ ...GROUP, id, isSample: false });
    expect(publicState.members).toEqual([{ id: expect.any(Number), role: "leader", displayName: "Aisyah", joinedAt: expect.any(String) }]);
    expect(publicState.tasks).toEqual([]);
    expect(publicState.events.map((event) => event.kind)).toEqual(["group_created"]);
    expect(publicState.viewer).toEqual({ signedIn: false, isMember: false, isLeader: false, memberId: null });
    expect((await state(path, leader)).viewer).toEqual({ signedIn: true, isMember: true, isLeader: true, memberId: publicState.members[0]!.id });
    expect((await state(path, visitor)).viewer).toEqual({ signedIn: true, isMember: false, isLeader: false, memberId: null });
    const visitorPage = await (await get(page, visitor)).text();
    expect(visitorPage).toContain("Join this Group");
    expect(visitorPage).not.toContain("Sign in to join");
    expect(visitorPage).not.toContain("Edit Group");
    await expectError(await json("POST", path + "/join"), 401, "sign_in_required");

    const memberId = await join(path, visitor);
    expect(await join(path, visitor)).toBe(memberId);
    const memberPage = await (await get(page, visitor)).text();
    expect(memberPage).toContain("Priya");
    expect(memberPage).not.toContain("Join this Group");
    expect(memberPage).not.toContain("Sign in to join");
    expect(memberPage).not.toContain("data-remove-member=");
    expect(memberPage).not.toContain("Delete Group");
    const memberState = await state(path, visitor);
    expect(memberState.viewer).toEqual({ signedIn: true, isMember: true, isLeader: false, memberId });
    expect(memberState.events.map((event) => event.kind)).toEqual(["member_joined", "group_created"]);

    const leaderPage = await (await get(page, leader)).text();
    expect(leaderPage).toContain("Edit Group");
    expect(leaderPage).toContain("Remove Member");
    expect(leaderPage).toContain("Delete Group");
    expect(leaderPage).toContain("Type the exact Group title");
  });

  test("renders Former member and escapes Brief and Task text", async () => {
    const { id, page, path, leader } = await createGroup();
    const member = await devLogin(testApp, "Former");
    const memberId = await join(path, member);
    testApp.db.run("DELETE FROM accounts WHERE display_name = 'Former'");
    const untrustedText = "<em>Plain text</em>";
    expect((await json("PATCH", path, leader, { brief: untrustedText })).status).toBe(200);
    testApp.db.query(
      "INSERT INTO tasks (group_id, position, title, effort, created_at, updated_at) VALUES ($id, 0, $title, 2, $now, $now)",
    ).run({ id, title: untrustedText, now: testApp.deps.now().toISOString() });
    const html = await (await get(page)).text();
    expect(html).not.toContain(untrustedText);
    expect(html).toContain("&lt;em&gt;Plain text&lt;/em&gt;");
    expect(html).toContain("Former member");
    expect(html).toContain('data-tasks-empty="true" hidden=""');
    const data = await state(path);
    expect(data.members.find((member) => member.id === memberId)?.displayName).toBe("Former member");
    expect(data.tasks[0]).toMatchObject({ title: untrustedText, status: "open", effort: 2 });
  });

  test("caps concurrent joins at twelve active Members", async () => {
    const { path } = await createGroup();
    const cookies = await Promise.all(Array.from({ length: 12 }, (_, index) => devLogin(testApp, "Member " + index)));
    const results = await Promise.all(cookies.map((cookie) => json("POST", path + "/join", cookie)));
    expect(results.filter((response) => response.status === 200)).toHaveLength(11);
    const failed = results.filter((response) => response.status !== 200);
    expect(failed).toHaveLength(1);
    await expectError(failed[0]!, 400, "group_full");
    expect((await state(path)).members).toHaveLength(12);
  });

  test("refuses joining Sample Groups", async () => {
    const { id, path, page } = await createGroup();
    testApp.db.query("UPDATE groups SET is_sample = 1 WHERE id = $id").run({ id });
    const visitor = await devLogin(testApp, "Visitor");
    await expectError(await json("POST", path + "/join", visitor), 403, "sample_group");
    const html = await (await get(page, visitor)).text();
    expect(html).toContain("Sample Group");
    expect(html).not.toContain("Join this Group");
  });

  test("non-Leaders cannot edit a Group, remove a Member, or delete the Group", async () => {
    const { path } = await createGroup();
    const member = await devLogin(testApp, "Wei Jie");
    const visitor = await devLogin(testApp, "Priya");
    const memberId = await join(path, member);
    for (const cookie of [member, visitor]) {
      await expectError(await json("PATCH", path, cookie, { title: "Renamed" }), 403, "leader_only");
      await expectError(await json("DELETE", path + "/members/" + memberId, cookie), 403, "leader_only");
      await expectError(await json("DELETE", path, cookie, { confirmTitle: GROUP.title }), 403, "leader_only");
    }
    await expectError(await json("PATCH", path, undefined, { title: "Renamed" }), 401, "sign_in_required");
  });

  test("the Group Leader can edit and remove a Member, reopening all of their Tasks", async () => {
    const { id, path, leader } = await createGroup();
    const cookie = await devLogin(testApp, "Wei Jie");
    const memberId = await join(path, cookie);
    const leaderId = (await state(path, leader)).viewer.memberId!;
    const removePath = path + "/members/";
    await expectError(await json("DELETE", removePath + leaderId, leader), 400, "cannot_remove_leader");
    await expectError(await json("PATCH", path, leader, { dueDate: "2026-12-32" }), 400, "invalid");
    await expectError(await json("PATCH", path, leader, { brief: "x".repeat(20_001) }), 400, "invalid");
    const fields = { title: "Revised", dueDate: "2027-01-03", brief: "New Brief." };
    expect((await json("PATCH", path, leader, { ...fields, title: " Revised " })).status).toBe(200);
    expect((await state(path)).group).toEqual({ ...fields, id, isSample: false });
    const old = testApp.deps.now().toISOString();
    const addTask = testApp.db.query(
      "INSERT INTO tasks (group_id, position, title, effort, status, holder_member_id, evidence_url, done_at, created_at, updated_at) " +
      "VALUES ($id, $position, $status, 2, $status, $holder, $evidence, $done, $now, $now)",
    );
    addTask.run({ id, position: 0, status: "done", holder: memberId, evidence: "https://example.com/evidence", done: old, now: old });
    addTask.run({ id, position: 1, status: "claimed", holder: memberId, evidence: null, done: null, now: old });
    addTask.run({ id, position: 2, status: "proposed", holder: memberId, evidence: null, done: null, now: old });
    addTask.run({ id, position: 3, status: "claimed", holder: leaderId, evidence: null, done: null, now: old });
    testApp.advanceMs(1_000);
    expect((await json("DELETE", removePath + memberId, leader)).status).toBe(200);
    const now = testApp.deps.now().toISOString();
    const data = await state(path, cookie);
    expect(data.viewer.isMember).toBe(false);
    expect(data.members.map((member) => member.id)).toEqual([leaderId]);
    expect(data.tasks.slice(0, 3)).toHaveLength(3);
    for (const task of data.tasks.slice(0, 3)) {
      expect(task).toMatchObject({ status: "open", holderMemberId: null, doneAt: null, evidenceUrl: null, updatedAt: now });
    }
    expect(data.tasks[3]).toMatchObject({ status: "claimed", holderMemberId: leaderId, updatedAt: old });
    expect(data.events.map((event) => event.kind)).toEqual([
      "member_removed", "task_released", "task_released", "task_released", "group_updated", "member_joined", "group_created",
    ]);
    expect(testApp.db.query("SELECT removed_at FROM members WHERE id = ?").get(memberId)).toEqual({ removed_at: now });

    testApp.advanceMs(1_000);
    expect(await join(path, cookie)).toBe(memberId);
    expect((await state(path, cookie)).events[0]?.kind).toBe("member_joined");
    expect(testApp.db.query("SELECT removed_at, joined_at FROM members WHERE id = ?").get(memberId)).toEqual({
      removed_at: null, joined_at: testApp.deps.now().toISOString(),
    });
  });

  test("deletion requires the exact title and returns the same 404 as invalid and missing IDs", async () => {
    const { id, path, leader } = await createGroup();
    await expectError(await json("DELETE", path, leader, { confirmTitle: GROUP.title + " " }), 400, "confirm_title_mismatch");
    expect((await state(path)).group.title).toBe(GROUP.title);
    expect((await json("DELETE", path, leader, { confirmTitle: GROUP.title })).status).toBe(200);
    for (const table of ["groups", "members", "events"]) {
      expect(testApp.db.query("SELECT * FROM " + table).all()).toEqual([]);
    }

    const missing = randomToken(16);
    for (const [prefix, suffix, accept] of [["/g/", "", undefined], ["/g/", "", "application/json"], [GROUPS + "/", "/state", undefined]] as const) {
      const absent = await get(prefix + missing + suffix, undefined, accept);
      const deleted = await get(prefix + id + suffix, undefined, accept);
      const invalid = await get(prefix + "invalid" + suffix, undefined, accept);
      expect([absent.status, deleted.status, invalid.status]).toEqual([404, 404, 404]);
      const body = await absent.text();
      expect(await deleted.text()).toBe(body);
      expect(await invalid.text()).toBe(body);
      if ((absent.headers.get("content-type") ?? "").includes("application/json")) {
        expect(JSON.parse(body)).toEqual({ error: { code: "not_found", message: "We couldn't find that page." } });
      } else {
        expect(body).toContain("We couldn&#39;t find that page.");
      }
    }
  });

  test("dashboard My Groups previews the latest membership and shows See more only for multiple Groups", async () => {
    const loggedOutHome = await get("/");
    expect(loggedOutHome.status).toBe(200);
    expect(await loggedOutHome.text()).not.toContain("data-my-groups");

    const member = await devLogin(testApp, "Wei Jie");
    const { id: existingId, path: existingPath } = await createGroup();
    const dashboards = ["/", "/me"];
    for (const url of dashboards) {
      const html = await (await get(url, member)).text();
      expect(html).toContain("data-my-groups");
      expect(html).toContain("You haven’t created or joined a Group yet.");
      expect(html).not.toContain("See more");
      expect(html).toContain('<a class="nav-link" href="/groups">My Groups</a>');
    }

    const created = await json("POST", GROUPS, member, { title: "Solar panel report", dueDate: "2026-12-10" });
    expect(created.status).toBe(201);
    const { id: createdId } = await created.json() as { id: string };
    for (const url of dashboards) {
      const html = await (await get(url, member)).text();
      expect(html).toContain(`href="/g/${createdId}"`);
      expect(html).not.toContain("See more");
    }

    // Join at the same timestamp: the later membership ID wins, not the earlier due date.
    await join(existingPath, member);
    for (const url of dashboards) {
      const html = await (await get(url, member)).text();
      expect(html).toContain(`href="/g/${existingId}"`);
      expect(html).not.toContain(`href="/g/${createdId}"`);
      expect(html).toMatch(/<a\b[^>]*href="\/groups"[^>]*>See more<\/a>/);
    }
  });

  test("/groups redirects signed-out visitors to login and has an empty state for new Members", async () => {
    const redirect = await get("/groups");
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get("Location")).toBe("/login?next=%2Fgroups");

    const response = await get("/groups", await devLogin(testApp));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("<h1>My Groups</h1>");
    expect(html).toContain("You haven’t created or joined a Group yet.");
    expect(html).toMatch(/<a\b[^>]*href="\/new"[^>]*>Start a Group<\/a>/);
  });

  test("/groups lists every active Group with its role, due date, and progress under strict CSP", async () => {
    const { id, leader, path } = await createGroup();
    const member = await devLogin(testApp, "Wei Jie");
    const other = await devLogin(testApp, "Priya");
    const removedMember = await join(path, other);
    expect((await json("DELETE", `${path}/members/${removedMember}`, leader)).status).toBe(200);
    const memberId = await join(path, member);

    async function addGroup(title: string, cookie: string) {
      const response = await json("POST", GROUPS, cookie, { ...GROUP, title });
      expect(response.status).toBe(201);
      return (await response.json() as { id: string }).id;
    }
    const removedId = await addGroup("Former Group", leader);
    const removedPath = `${GROUPS}/${removedId}`;
    const removedIdInGroup = await join(removedPath, member);
    expect((await json("DELETE", `${removedPath}/members/${removedIdInGroup}`, leader)).status).toBe(200);
    const createdId = await addGroup("Solar panel report", member);
    const anotherId = await addGroup("Rainwater study", member);
    const sampleId = await addGroup("Example assignment", member);
    // Give the Sample Group an account membership so the Sample Group filter is exercised.
    testApp.db.query("UPDATE groups SET is_sample = 1 WHERE id = ?").run(sampleId);

    const now = testApp.deps.now().toISOString();
    testApp.db.query(
      `INSERT INTO tasks (group_id, position, title, effort, status, holder_member_id, done_at, created_at, updated_at)
       VALUES (?, 0, 'Draw plan', 2, 'done', ?, ?, ?, ?), (?, 1, 'List materials', 2, 'open', NULL, NULL, ?, ?)`,
    ).run(id, memberId, now, now, now, id, now, now);

    const response = await get("/groups", member);
    expect(response.status).toBe(200);
    const csp = response.headers.get("Content-Security-Policy")?.split("; ");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    const html = await response.text();
    expect(html).not.toMatch(/<style\b|<script\b(?![^>]*\bsrc=)|<script\b[^>]*>[^<]+|\s(?:on[a-z]+|style)\s*=/i);
    expect(html).toContain("<title>My Groups · Siapa Carry?</title>");
    expect(html).not.toContain("See more");
    const groupRow = (groupId: string) => html.match(new RegExp(`href="/g/${groupId}"[^>]*>(.*?)</a>`))?.[1];
    const joined = groupRow(id);
    expect(joined).toContain(GROUP.title);
    expect(joined).not.toContain("Group Leader");
    expect(joined).toContain("Due date: 20 Dec 2026");
    expect(joined).toContain("2 Members · 1/2 Tasks done");
    expect(groupRow(createdId)).toContain("Solar panel report");
    expect(groupRow(createdId)).toContain("Group Leader");
    expect(groupRow(anotherId)).toContain("Rainwater study");
    expect(groupRow(removedId)).toBeUndefined();
    expect(groupRow(sampleId)).toBeUndefined();
  });
});
