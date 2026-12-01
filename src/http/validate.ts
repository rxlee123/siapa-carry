import type { Context } from "hono";
import type { z } from "zod";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "../types.ts";

/**
 * Parses the JSON body against `schema`. Throws ApiError 400:
 * `bad_request` when the body isn't JSON, `invalid` when a field is wrong.
 */
export async function readJson<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new ApiError(400, "bad_request", "error.bad_request");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "body";
    throw new ApiError(400, "invalid", "error.invalid_field", { field });
  }
  return result.data;
}

/** Parses a numeric route parameter such as `:id` in /api/tasks/:id. */
export function intParam(c: Context<AppEnv>, name: string): number {
  const value = Number(c.req.param(name));
  if (!Number.isSafeInteger(value) || value < 1) throw new ApiError(404, "not_found", "error.not_found");
  return value;
}
