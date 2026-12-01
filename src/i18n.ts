import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import { instance } from "./instance.ts";
import type { AppEnv, Locale, Translate } from "./types.ts";

export const LOCALES: readonly Locale[] = ["en", "ms"];
export const LANG_COOKIE = "lang";
const LOCALES_DIR = join(import.meta.dir, "..", "locales");

type Messages = Record<string, string>;

/**
 * Loads `locales/<locale>.json` into a flat key map per locale.
 * `locales/en.json` is the source of truth; `locales/ms.json` is maintained by ILMUcode.
 */
export function loadMessages(dir = LOCALES_DIR): Record<Locale, Messages> {
  const result = { en: {}, ms: {} } as Record<Locale, Messages>;
  for (const locale of LOCALES) {
    const filePath = join(dir, `${locale}.json`);
    if (!existsSync(filePath)) continue;
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`locales/${locale}.json must be a JSON object of key: string.`);
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== "string") throw new Error(`locales/${locale}.json: "${key}" must be a string.`);
      result[locale][key] = value;
    }
  }
  return result;
}

const messages = loadMessages();

/** A key missing from `ms` falls back to `en`; a key missing from both returns the key itself. */
export function translator(locale: Locale, source: Record<Locale, Messages> = messages): Translate {
  return (key, vars) => {
    const template = source[locale][key] ?? source.en[key] ?? key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.hasOwn(vars, name) ? String(vars[name]) : match,
    );
  };
}

/** `lang` cookie first, then the Instance default (`auto` reads Accept-Language). */
export function pickLocale(cookie: string | undefined, acceptLanguage: string | undefined): Locale {
  if (cookie === "en" || cookie === "ms") return cookie;
  if (instance.defaultLocale !== "auto") return instance.defaultLocale;
  return preferredFromHeader(acceptLanguage);
}

function preferredFromHeader(header: string | undefined): Locale {
  if (!header) return "en";
  const ranked = header
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().toLowerCase().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag, q: q ? Number(q.slice(2)) || 0 : 1 };
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of ranked) {
    const base = tag.split("-")[0];
    if (base === "ms") return "ms";
    if (base === "en") return "en";
  }
  return "en";
}

export function i18nMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const locale = pickLocale(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
    c.set("locale", locale);
    c.set("t", translator(locale));
    await next();
  };
}
