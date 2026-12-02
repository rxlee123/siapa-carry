import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTestApp, type TestApp } from "./helpers.ts";

const LOCALES_DIR = join(import.meta.dir, "..", "locales");

type Flat = Record<string, string>;

function loadFlat(name: string): Flat {
  return JSON.parse(readFileSync(join(LOCALES_DIR, name), "utf8")) as Flat;
}

function placeholdersOf(value: string | undefined): string[] {
  return [...String(value ?? "").matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();
}

let testApp: TestApp | null = null;

afterEach(() => {
  testApp?.close();
  testApp = null;
});

function setup(): TestApp {
  testApp = createTestApp();
  return testApp;
}

const NO_INLINE_SCRIPT = /<script\b(?![^>]*\bsrc=)|\s(?:on\w+|style)\s*=/i;

test("locales/ms.json has every en.json key, no extras, and matching placeholders", () => {
  const en = loadFlat("en.json");
  const ms = loadFlat("ms.json");

  const missing = Object.keys(en).filter((key) => !(key in ms));
  expect(missing).toEqual([]);

  const extra = Object.keys(ms).filter((key) => !(key in en));
  expect(extra).toEqual([]);

  for (const [key, enValue] of Object.entries(en)) {
    expect(`${key}: ${placeholdersOf(ms[key] ?? "")}`).toEqual(`${key}: ${placeholdersOf(enValue)}`);
  }
});

test("locales/sample.ms.json mirrors sample.en.json's shape and limits", () => {
  type SampleTask = { title: string; description: string; effort: number };
  type Sample = { title: string; brief: string; tasks: SampleTask[] };
  const en = JSON.parse(readFileSync(join(LOCALES_DIR, "sample.en.json"), "utf8")) as Sample;
  const ms = JSON.parse(readFileSync(join(LOCALES_DIR, "sample.ms.json"), "utf8")) as Sample;
  expect(Object.keys(ms).sort()).toEqual(Object.keys(en).sort());
  expect(ms.tasks).toHaveLength(10);
  for (const task of ms.tasks) {
    expect(task.title.length).toBeLessThanOrEqual(80);
    expect(task.description.length).toBeLessThanOrEqual(300);
    expect([1, 2, 3, 5, 8]).toContain(task.effort);
  }
});

test("ms.json uses the glossary terms from CONTEXT.md", () => {
  const ms = loadFlat("ms.json");
  const glossary: Array<[string, string]> = [
    ["group.members", "Ahli"],
    ["group.leader", "Ketua Kumpulan"],
    ["task.claim", "Ambil"],
    ["task.effort", "Mata usaha"],
    ["receipt.title", "Resit"],
    ["lecturer.link", "Pautan Pensyarah"],
    ["group.brief", "Taklimat tugasan"],
  ];
  for (const [key, term] of glossary) expect(ms[key]).toBe(term);
});

test("every page renders the language switch in the footer under strict CSP", async () => {
  const { app } = setup();
  const pages = ["/", "/login", "/privacy", "/does-not-exist"];
  for (const path of pages) {
    const res = await app.request(path);
    const html = await res.text();
    expect(html).toContain("data-language-switch");
    expect(html).toContain('data-lang="en"');
    expect(html).toContain('data-lang="ms"');
    expect(html).toContain(">English</button>");
    expect(html).toContain(">Bahasa Melayu</button>");
    expect(html).not.toMatch(NO_INLINE_SCRIPT);
  }
});

test("the current language is marked in the footer, and app.js disables it and reloads on switch", async () => {
  const { app } = setup();
  const en = await (await app.request("/")).text();
  expect(en).toContain('data-current-lang="en"');

  const ms = await (await app.request("/", { headers: { Cookie: "lang=ms" } })).text();
  expect(ms).toContain('data-current-lang="ms"');
  expect(ms).toContain("Bahasa Melayu");

  const js = await (await app.request("/app.js")).text();
  const source = extractFunction(js, "setupLanguageSwitch");
  expect(source).toContain('option.dataset.lang === current');
  expect(source).toContain("max-age=31536000");
  expect(source).toContain("window.location.reload()");
});

test("the lang cookie picks Bahasa Melayu for pages and the Sample Group", async () => {
  const { app } = setup();
  const res = await app.request("/", { headers: { Cookie: "lang=ms", "Accept-Language": "en" } });
  const html = await res.text();
  expect(res.status).toBe(200);
  expect(html).toContain("Bahagi tugasan kumpulan dengan adil");
  expect(html).toContain('lang="ms"');

  const sample = await app.request("/sample", {
    method: "POST",
    headers: { Cookie: "lang=ms", Origin: "http://localhost:3000", "Content-Type": "application/json", Accept: "application/json" },
    body: "{}",
  });
  expect(sample.status).toBe(201);
  const { id } = await sample.json() as { id: string };
  const group = await (await app.request(`/g/${id}`, { headers: { Cookie: "lang=ms" } })).text();
  expect(group).toContain("Pembentangan kumpulan: kesan media sosial");
});

/** Pulls a top-level function's source out of the bundled app.js text. */
function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}`);
  if (start === -1) throw new Error(`${name} not found in app.js`);
  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; index++) {
    if (source[index] === "{") depth++;
    else if (source[index] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`Unbalanced braces in ${name}`);
}
