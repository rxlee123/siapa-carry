import type { Context } from "hono";
import type { z } from "zod";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "../types.ts";

export function requireJson(c: Context<AppEnv>) {
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new ApiError(415, "bad_content_type", "error.bad_content_type");
}

/**
 * Parses the JSON body against `schema`. Throws ApiError 400:
 * `bad_request` when the body isn't JSON, `invalid` when a field is wrong.
 */
export async function readJson<S extends z.ZodType>(
  c: Context<AppEnv>, schema: S, fieldKeys?: Record<string, string>,
): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new ApiError(400, "bad_request", "error.bad_request");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "body";
    const fieldKey = fieldKeys && Object.hasOwn(fieldKeys, field) ? fieldKeys[field] : undefined;
    if (fieldKeys && !fieldKey) throw new ApiError(400, "invalid", "error.bad_request");
    throw new ApiError(400, "invalid", "error.invalid_field", { field: fieldKey ? c.var.t(fieldKey) : field });
  }
  return result.data;
}

/** Parses a numeric route parameter such as `:id` in /api/tasks/:id. */
export function intParam(c: Context<AppEnv>, name: string): number {
  const value = Number(c.req.param(name));
  if (!Number.isSafeInteger(value) || value < 1) throw new ApiError(404, "not_found", "error.not_found");
  return value;
}
