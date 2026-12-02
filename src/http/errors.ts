import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { translator } from "../i18n.ts";
import type { AppEnv } from "../types.ts";

/**
 * An error the user should see. `messageKey` is a locale key; the error handler
 * translates it, so routes never build user-facing messages themselves.
 *
 *   throw new ApiError(403, "leader_only", "error.leader_only");
 *
 * Under /api it becomes `{ error: { code, message } }`; on pages, an error page.
 */
export class ApiError extends Error {
  override name = "ApiError";
  readonly status: number;
  readonly code: string;
  readonly messageKey: string;
  readonly vars: Record<string, string | number> | undefined;

  constructor(status: number, code: string, messageKey: string, vars?: Record<string, string | number>) {
    super(`${code} (${messageKey})`);
    this.status = status;
    this.code = code;
    this.messageKey = messageKey;
    this.vars = vars;
  }
}

/** Requests that get JSON errors rather than HTML error pages. */
export function wantsJson(c: Context<AppEnv>): boolean {
  const path = c.req.path;
  if (path.startsWith("/api/")) return true;
  return (c.req.header("accept") ?? "").includes("application/json");
}

export type ErrorPageRenderer = (c: Context<AppEnv>, status: number, message: string) => Response | Promise<Response>;

export function errorHandler(renderPage: ErrorPageRenderer): ErrorHandler<AppEnv> {
  return async (err, c) => {
    const t = c.get("t") ?? translator("en");
    const status = err instanceof ApiError || err instanceof HTTPException ? err.status : 500;
    let code = "internal";
    let message: string;

    if (status === 500 || (status >= 500 && !(err instanceof ApiError))) {
      // Even an error's name can contain untrusted data. Never log the exception itself.
      console.error(`[error] ${c.req.method} ${safePath(c)}: Request failed`);
      message = t("error.internal");
    } else if (err instanceof ApiError) {
      code = err.code;
      message = t(err.messageKey, err.vars);
    } else {
      code = status === 413 ? "payload_too_large" : status === 404 ? "not_found" : "bad_request";
      message = t(`error.${code}`);
    }

    if (wantsJson(c)) return c.json({ error: { code, message } }, status as 400);
    return renderPage(c, status, message);
  };
}

export function notFoundHandler(renderPage: ErrorPageRenderer): NotFoundHandler<AppEnv> {
  return (c) => {
    const t = c.get("t") ?? translator("en");
    const message = t("error.not_found");
    if (wantsJson(c)) return c.json({ error: { code: "not_found", message } }, 404);
    return renderPage(c, 404, message);
  };
}

/** The matched route pattern, never the real path: real paths hold Group IDs and tokens. */
export function safePath(c: Context): string {
  try {
    const route = matchedRoutes(c).findLast(({ path }) => path && !path.endsWith("*"));
    return route?.path ?? "(unmatched)";
  } catch {
    return "(unmatched)";
  }
}
