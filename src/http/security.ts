import type { Context, MiddlewareHandler } from "hono";
import { instance } from "../instance.ts";
import { ApiError, safePath } from "./errors.ts";
import type { AppEnv } from "../types.ts";

export const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self'",
  "script-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  ...(instance.frameAncestors ? [`frame-ancestors ${instance.frameAncestors}`] : []),
].join("; ");

function applySecurityHeaders(c: Context<AppEnv>): void {
  c.header("Content-Security-Policy", CSP);
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("Cache-Control", "no-store");
}

/**
 * Security headers on every response. The CSP allows no inline scripts, no
 * inline event handlers and no `style="..."` attributes, so pages put all CSS in
 * `public/style.css` and load behaviour from same-origin scripts.
 */
export function securityHeaders(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    applySecurityHeaders(c);
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request protection for every state-changing request:
 * - an Origin header, when present, must equal PUBLIC_URL's origin;
 * - under /api, the body must be JSON or multipart (HTML forms on other sites
 *   can't send JSON without a CORS preflight, which this app never allows).
 */
export function requestGuard(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("origin");
      if (origin !== undefined && origin !== c.get("deps").config.publicOrigin) {
        throw new ApiError(403, "bad_origin", "error.bad_origin");
      }
      if (c.req.path.startsWith("/api/")) {
        const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        const hasBody = c.req.method !== "DELETE" || c.req.raw.body !== null || type !== "";
        if (hasBody && type !== "application/json" && type !== "multipart/form-data") {
          throw new ApiError(415, "bad_content_type", "error.bad_content_type");
        }
      }
    }
    await next();
  };
}

/** One line per request: method, route pattern, status, milliseconds. Never real paths or bodies. */
export function requestLogger(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const start = performance.now();
    await next();
    if (c.get("deps").config.nodeEnv === "test") return;
    const ms = Math.round(performance.now() - start);
    console.log(`${c.req.method} ${safePath(c)} ${c.res.status} ${ms}ms`);
  };
}
