import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { AI_TIMEOUT_MS, createFakeAiClient, type AiErrorKind, type ImageMime } from "../src/ai/index.ts";
import { instance } from "../src/instance.ts";
import { createTestApp, devLogin, type TestApp } from "./helpers.ts";

// 3×2 images, including the three WebP header variants.
const PHOTOS = [
  ["photo.PNG", "image/png", "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAC0lEQVR4nGNgwAQAABQAAX3+Hu4AAAAASUVORK5CYII="],
  ["photo.jpg", "image/jpeg", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ/AB//Z"],
  ["lossy.webp", "image/webp", "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoDAAIAAUAmJaQAA3AA/v02aAA="],
  ["lossless.webp", "image/webp", "UklGRhoAAABXRUJQVlA4TA4AAAAvAkAAAAcQEf0PRET/Aw=="],
  ["extended.webp", "image/webp", "UklGRkYAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAICAgICAgAFZQOCAYAAAAMAEAnQEqAwACAAFAJiWkAANwAP79NmgA"],
] as const satisfies ReadonlyArray<readonly [string, ImageMime, string]>;
const png = () => Buffer.from(PHOTOS[0][2], "base64");
const scannedPdf = () => Bun.file(import.meta.dir + "/fixtures/scanned.pdf");
const MANUAL = " You can add Tasks manually below.";
let testApp: TestApp;
beforeEach(() => { testApp = createTestApp(); });
afterEach(() => { testApp.close(); });

function upload(cookie: string, file: Blob | Buffer<ArrayBuffer>, filename: string) {
  const form = new FormData();
  // The multipart MIME is deliberately generic; the server must detect it itself.
  form.append("file", new Blob([file], { type: "application/octet-stream" }), filename);
  return testApp.app.request("/api/briefs/extract", { method: "POST", headers: { Cookie: cookie }, body: form });
}

test.each(PHOTOS)("%s reaches the AI with the detected MIME and counts as an image call", async (name, mime, encoded) => {
  const readImage = mock(testApp.deps.ai.readImage);
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  const photo = Buffer.from(encoded, "base64");
  const res = await upload(cookie, photo, name);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    text: "Group assignment: write a 2,000-word report and give a 10-minute presentation.", truncated: false,
  });
  expect(readImage).toHaveBeenCalledTimes(1);
  expect(readImage).toHaveBeenCalledWith(photo, mime, expect.any(AbortSignal));
  expect(testApp.db.query("SELECT account_id, group_id, kind, created_at FROM ai_calls").all()).toEqual([
    { account_id: 1, group_id: null, kind: "image", created_at: testApp.deps.now().toISOString() },
  ]);
});

async function expectError(res: Response, status: number, code: string, message: string) {
  expect(res.status).toBe(status);
  expect(await res.json()).toEqual({ error: { code, message } });
}

async function createGroup(cookie: string) {
  const res = await testApp.app.request("/api/groups", {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Campus garden", brief: "Draw a plan.", dueDate: "2026-12-20" }),
  });
  expect(res.status).toBe(201);
  return (await res.json() as { id: string }).id;
}

test("a scanned PDF reaches the AI intact, and its extracted text is normalized and cut at 20,000 characters", async () => {
  const start = "Café\nDraw a plan.\n";
  const padding = "x".repeat(19_999 - start.length);
  const readImage = mock(async () => ` \tCafe\u0301\r\nDraw a\0 plan.\r${padding}😀 extra `);
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  const file = scannedPdf();
  const original = Buffer.from(await file.arrayBuffer());
  const res = await upload(cookie, file, "scanned.pdf");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ text: start + padding, truncated: true });
  expect(readImage).toHaveBeenCalledTimes(1);
  expect(readImage).toHaveBeenCalledWith(original, "application/pdf", expect.any(AbortSignal));
  expect(testApp.db.query("SELECT group_id, kind FROM ai_calls").all()).toEqual([{ group_id: null, kind: "image" }]);
});

test("the photo's dimensions, not its file size, enforce the 8 MP limit", async () => {
  const readImage = mock(testApp.deps.ai.readImage);
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  const header = png().subarray(0, 33);
  header.writeUInt32BE(4000, 16);
  header.writeUInt32BE(2500, 20);
  await expectError(await upload(cookie, header, "big.png"), 400, "image_too_large", "Crop the photo to the assignment instructions.");
  expect(readImage).not.toHaveBeenCalled();
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
});

test("corrupt image headers and mismatched extensions never reach the AI", async () => {
  const readImage = mock(testApp.deps.ai.readImage);
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  for (const [name, mime, encoded] of PHOTOS) {
    const bytes = Buffer.from(encoded, "base64").subarray(0, mime === "image/webp" ? 20 : 12);
    await expectError(await upload(cookie, bytes, name), 400, "invalid_image", "We couldn't read this image. Try another PNG, JPEG, or WebP file.");
  }
  await expectError(await upload(cookie, png(), "not-a-jpeg.jpeg"), 400, "unsupported_file_type", "Choose a valid PDF, Word (.docx), PNG, JPEG, or WebP file.");
  expect(readImage).not.toHaveBeenCalled();
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
});

test("drafts and image reads share one rolling 24-hour account cap", async () => {
  const leader = await devLogin(testApp, "Aisyah");
  const group = await createGroup(leader);
  const draft = () => testApp.app.request(`/api/groups/${group}/draft`, {
    method: "POST", headers: { Cookie: leader, "Content-Type": "application/json" }, body: "{}",
  });
  const photo = () => upload(leader, png(), "photo.png");
  const capMessage = "You've reached the limit of 10 AI calls in 24 hours." + MANUAL;
  expect((await draft()).status).toBe(200);
  testApp.advanceMs(1);
  expect((await draft()).status).toBe(200);
  for (let i = 0; i < 8; i++) expect((await photo()).status).toBe(200);
  await expectError(await photo(), 429, "ai_daily_cap", capMessage);
  await expectError(await draft(), 429, "ai_daily_cap", capMessage);
  const other = await devLogin(testApp, "Priya");
  expect((await upload(other, png(), "photo.png")).status).toBe(200);
  testApp.advanceMs(24 * 60 * 60_000 - 2);
  await expectError(await photo(), 429, "ai_daily_cap", capMessage);
  testApp.advanceMs(1); // Only the first draft is now exactly 24 hours old.
  expect((await photo()).status).toBe(200);
  await expectError(await draft(), 429, "ai_daily_cap", capMessage);
});

const AI_ERRORS = [
  ["unavailable", 503, "AI is off on this site."],
  ["timeout", 504, "AI took too long."],
  ["rate_limited", 429, "Too many requests, try again in a minute."],
  ["no_credit", 503, "AI credit has run out, so type the Tasks."],
  ["bad_output", 502, "AI couldn't read this Brief."],
  ["upstream", 502, "AI couldn't draft Tasks right now."],
] as const satisfies ReadonlyArray<readonly [AiErrorKind, number, string]>;

test.each(AI_ERRORS)("image read error %s matches the draft error and counts toward the cap", async (kind, status, message) => {
  testApp.deps.ai = createFakeAiClient({ failWith: kind });
  const cookie = await devLogin(testApp);
  await expectError(await upload(cookie, png(), "photo.png"), status, `ai_${kind}`, message + MANUAL);
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([{ kind: "image" }]);
});

test("image extraction stops after 45 seconds even if the AI ignores the abort signal", async () => {
  let signal: AbortSignal | undefined;
  testApp.deps.ai = { ...testApp.deps.ai, readImage: (_bytes, _mime, abortSignal) => {
    signal = abortSignal;
    return new Promise(() => {});
  } };
  const cookie = await devLogin(testApp);
  const schedule = globalThis.setTimeout;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, delay?: number) =>
    schedule(callback, delay === AI_TIMEOUT_MS ? 0 : delay)) as typeof setTimeout);
  try {
    await expectError(await upload(cookie, png(), "photo.png"), 504, "ai_timeout", "AI took too long." + MANUAL);
    expect(timer.mock.calls.some(([, delay]) => delay === 45_000)).toBe(true);
    expect(signal?.aborted).toBe(true);
  } finally {
    timer.mockRestore();
  }
});

const IMAGES_OFF = "AI is off for photos and scans on this site. Upload a PDF with selectable text or a Word (.docx) file, or paste the Brief.";

async function expectUploadControls(cookie: string, imagesEnabled: boolean) {
  const group = await createGroup(cookie);
  for (const path of ["/new", `/g/${group}`]) {
    const res = await testApp.app.request(path, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)|\s(?:on\w+|style)\s*=/i);
    if (imagesEnabled) {
      expect(html).toContain('accept=".pdf,.docx,image/png,image/jpeg,image/webp"');
      expect(html).toContain("Upload PDF, Word, photo, or scan");
      expect(html).not.toContain(IMAGES_OFF);
    } else {
      expect(html).toContain('accept=".pdf,.docx"');
      expect(html).toContain(IMAGES_OFF);
    }
  }
}

test("/new and Group edit advertise photos and scans when AI is available", async () => {
  await expectUploadControls(await devLogin(testApp), true);
});

async function expectImageBriefsOff() {
  const readImage = mock(testApp.deps.ai.readImage);
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  await expectUploadControls(cookie, false);
  await expectError(await upload(cookie, png(), "photo.png"), 503, "ai_unavailable", IMAGES_OFF);
  await expectError(await upload(cookie, scannedPdf(), "scanned.pdf"), 503, "ai_unavailable", IMAGES_OFF);
  const res = await upload(cookie, Bun.file(import.meta.dir + "/fixtures/brief.pdf"), "brief.pdf");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ text: "Plan a campus garden.", truncated: false });
  expect(readImage).not.toHaveBeenCalled();
  expect(testApp.db.query("SELECT kind FROM ai_calls").all()).toEqual([]);
}

test("with no AI configured, only text PDFs and Word files are offered", async () => {
  testApp.close();
  testApp = createTestApp({ env: { AI_FAKE: undefined } });
  expect(testApp.deps.ai.available).toBe(false);
  await expectImageBriefsOff();
});

function pdfWithTextAndImage(label: string): Buffer<ArrayBuffer> {
  const objects = [
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj",
    "3 0 obj<</Type/Page/MediaBox[0 0 200 100]/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/XObject<</Im0 6 0 R>>>>>>endobj",
    (() => {
      const stream = `BT /F1 14 Tf 10 80 Td (${label}) Tj ET\nq 10 0 0 10 10 20 cm /Im0 Do Q`;
      return `4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream\nendobj`;
    })(),
    "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
    "6 0 obj<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB/BitsPerComponent 8/Length 3>>stream\n\xff\x00\x00\nendstream\nendobj",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += obj + "\n";
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

test("a PDF with both text and embedded images uses vision when enabled, and falls back to text when vision is off", async () => {
  const readImage = mock(async () => "Campus garden plan\nDiagram: 3 raised beds beside the south fence.");
  testApp.deps.ai = { ...testApp.deps.ai, readImage };
  const cookie = await devLogin(testApp);
  const mixedPdf = pdfWithTextAndImage("Campus garden plan");

  const withVision = await upload(cookie, mixedPdf, "diagram-brief.pdf");
  expect(withVision.status).toBe(200);
  expect(await withVision.json()).toEqual({
    text: "Campus garden plan\nDiagram: 3 raised beds beside the south fence.",
    truncated: false,
  });
  expect(readImage).toHaveBeenCalledTimes(1);
  expect(readImage).toHaveBeenCalledWith(mixedPdf, "application/pdf", expect.any(AbortSignal));

  const previous = instance.imageBriefs;
  instance.imageBriefs = false;
  try {
    const withoutVision = await upload(cookie, mixedPdf, "diagram-brief.pdf");
    expect(withoutVision.status).toBe(200);
    expect(await withoutVision.json()).toEqual({ text: "Campus garden plan", truncated: false });
    expect(readImage).toHaveBeenCalledTimes(1);
  } finally {
    instance.imageBriefs = previous;
  }
});

test("the Instance can turn off photo and scanned Briefs while drafting stays available", async () => {
  const previous = instance.imageBriefs;
  instance.imageBriefs = false;
  try {
    expect(testApp.deps.ai.available).toBe(true);
    await expectImageBriefsOff();
  } finally {
    instance.imageBriefs = previous;
  }
});
