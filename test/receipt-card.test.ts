import { expect, test } from "bun:test";
import { translator } from "../src/i18n.ts";
import { instance } from "../src/instance.ts";
import { buildReceiptCardData, receiptCardLayout, truncateName, wrapTitle } from "../src/receipt-card.ts";
import type { Receipt } from "../src/receipt.ts";
import { createTestApp, devLogin } from "./helpers.ts";

const groupId = "privateGroupIdentifier";
const brief = "Keep these assignment instructions private.";
const evidenceUrl = "https://evidence.example/private-work";
const title = 'Campus garden: "Water & soil" <2026>';
const name = "W".repeat(40);
const publicUrl = `https://user:password@siapacarry.rxlee.com/g/${groupId}?private=yes#secret`;
const t = translator("en");

function expectPrivate(payload: string, id = groupId) {
  for (const secret of [brief, evidenceUrl, id, "/g/"]) expect(payload).not.toContain(secret);
}

function makeReceipt(memberCount: number) {
  return {
    group: { id: groupId, title, dueDate: "2026-12-20", isSample: false, brief },
    generatedAt: "2026-12-06T12:30:00.000Z",
    totalEffort: 12,
    members: Array.from({ length: memberCount }, (_, i): Receipt["members"][number] => ({
      id: i + 1,
      displayName: i === 0 ? name : `Member ${i + 1}`,
      role: i === 0 ? "leader" : "member",
      sharePercent: i === 0 ? 42 : 0,
      doneEffort: i === 0 ? 3 : 0,
      claimedEffort: i === 0 ? 2 : 0,
      totalEffort: i === 0 ? 5 : 0,
      doneTasks: i === 0 ? [{ id: 1, title: "Measure soil", effort: 3, evidenceUrl, doneAt: "2026-12-06T12:20:00.000Z" }] : [],
      claimedTasks: i === 0 ? [{ id: 2, title: "Write conclusion", effort: 2 }] : [],
    })),
    unclaimedTasks: [],
  } satisfies Receipt & { group: { brief: string } };
}

test("the Receipt card allowlists only the Group title, Member summaries, tagline and Instance host", () => {
  const data = buildReceiptCardData(makeReceipt(13), publicUrl, t);
  expect(data).toEqual({
    title,
    members: [
      { displayName: name, sharePercent: 42, totalEffort: 5, doneCount: 1, colorIndex: 0 },
      ...Array.from({ length: 11 }, (_, i) => ({
        displayName: `Member ${i + 2}`, sharePercent: 0, totalEffort: 0, doneCount: 0, colorIndex: i + 1,
      })),
    ],
    tagline: `Who carried? Split fairly with ${instance.name}`,
    host: "siapacarry.rxlee.com",
  });
  expectPrivate(JSON.stringify(data));
});

test("all 1–12 Member layouts fit the 1080 × 1350 card without crossing the header or footer", () => {
  for (let count = 1; count <= 12; count++) {
    const { width, height, bodyTop, footerTop, rowHeight, rowGap, rows } = receiptCardLayout(count);
    expect([width, height]).toEqual([1080, 1350]);
    expect(rows).toHaveLength(count);
    expect(rowHeight).toBeGreaterThan(0);
    for (const [i, y] of rows.entries()) {
      expect(y).toBeGreaterThanOrEqual(bodyTop);
      expect(y + rowHeight - rowGap).toBeLessThan(footerTop);
      if (i > 0) expect(y - rows[i - 1]!).toBeGreaterThanOrEqual(rowHeight - rowGap);
    }
  }
  expect(receiptCardLayout(6).nameSize).toBeGreaterThan(receiptCardLayout(12).nameSize);
});

test("long names end in an ellipsis without splitting graphemes or exceeding their measured width", () => {
  const measure = (text: string) => Array.from(text).length * 30;
  expect(truncateName("Wei Jie", 24, 540, measure)).toBe("Wei Jie");
  expect(truncateName(name, 24, 540, measure)).toBe("W".repeat(17) + "…");
  expect(truncateName("e\u0301e\u0301e\u0301e\u0301", 3, 540, measure)).toBe("e\u0301e\u0301…");
});

test("the Group title wraps naturally or breaks a long word, with an ellipsis on overflow", () => {
  const measure = (text: string) => text.length * 30;
  expect(wrapTitle("Campus garden planning", 450, measure)).toEqual(["Campus garden", "planning"]);
  expect(wrapTitle("W".repeat(80), 450, measure)).toEqual(["W".repeat(15), "W".repeat(14) + "…"]);
});

test("the public Receipt offers a CSP-safe image preview with only the shareable payload", async () => {
  const app = createTestApp({ env: { PUBLIC_URL: publicUrl } });
  try {
    const cookie = await devLogin(app, "Aisyah & Wei Jie");
    const post = async (path: string, data: object) => app.app.request(path, {
      method: "POST",
      headers: { Cookie: cookie, Origin: app.deps.config.publicOrigin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const created = await post("/api/groups", { title, brief, dueDate: "2026-12-20" });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };
    const task = await post(`/api/groups/${id}/tasks`, { title: "Measure soil", effort: 3 });
    expect(task.status).toBe(201);
    const { id: taskId } = await task.json() as { id: number };
    expect((await post(`/api/tasks/${taskId}/claim`, {})).status).toBe(200);
    expect((await post(`/api/tasks/${taskId}/finish`, { evidenceUrl })).status).toBe(200);

    const response = await app.app.request(`/g/${id}/receipt`, { headers: { Cookie: "lang=en" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    const html = await response.text();
    expect(html).toContain(evidenceUrl); // In the full Receipt, not the image payload.
    expect(html).toMatch(/<button\b[^>]*\bdata-open-receipt-card\b[^>]*>Share as image<\/button>/);
    expect(html).toContain('<h2 id="receipt-card-heading">Share this card?</h2>');
    expect(html).toContain("This card shows Members&#39; display names. It never includes the Brief, Evidence links or the Group link.");
    expect(html).toContain('<canvas width="1080" height="1350"');
    expect(html).toContain('download="siapa-carry-receipt.png"');
    expect(html).toContain('<script src="/receipt-card.js" type="module">');
    expect(html).not.toMatch(/<script(?! src=)|\s(?:style|on\w+)=/i);

    let payload = "";
    await new HTMLRewriter().on("dialog[data-receipt-card]", {
      element(element) { payload = element.getAttribute("data-receipt-card") ?? ""; },
    }).transform(new Response(html)).text();
    // HTMLRewriter returns the attribute with its character references intact.
    const entities: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#39;": "'" };
    payload = payload.replace(/&(?:quot|amp|lt|gt|#39);/g, (entity) => entities[entity]!);
    expect(JSON.parse(payload)).toEqual({
      title,
      members: [{ displayName: "Aisyah & Wei Jie", sharePercent: 100, totalEffort: 3, doneCount: 1, colorIndex: 0 }],
      tagline: `Who carried? Split fairly with ${instance.name}`,
      host: "siapacarry.rxlee.com",
    });
    expectPrivate(payload, id);
  } finally {
    app.close();
  }
});

test("the Receipt card renderer is served as same-origin JavaScript with security headers", async () => {
  const { app, close } = createTestApp();
  try {
    const response = await app.request("/receipt-card.js");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/javascript/);
    expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  } finally {
    close();
  }
});
