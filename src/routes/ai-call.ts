import type { Database } from "bun:sqlite";
import type { Context } from "hono";
import { getBunServer } from "hono/bun";
import { AI_TIMEOUT_MS, AiError, type AiErrorKind } from "../ai/index.ts";
import { ApiError } from "../http/errors.ts";
import type { AppEnv } from "../types.ts";

const DAY_MS = 24 * 60 * 60_000;
const DAILY_CALL_LIMIT = 10;
const AI_STATUS = {
  unavailable: 503, timeout: 504, rate_limited: 429, no_credit: 503, bad_output: 502, upstream: 502,
} satisfies Record<AiErrorKind, number>;

type CallKind = "draft" | "image";

export const aiError = (kind: AiErrorKind) => new ApiError(AI_STATUS[kind], `ai_${kind}`, `ai.error.${kind}`);

export function requireAiCallRoom(db: Database, accountId: number, time: Date): void {
  const since = new Date(time.getTime() - DAY_MS).toISOString();
  const { count } = db.query<{ count: number }, { accountId: number; since: string }>(
    `SELECT COUNT(*) AS count FROM ai_calls
     WHERE account_id = $accountId AND kind IN ('draft', 'image') AND created_at > $since`,
  ).get({ accountId, since })!;
  if (count >= DAILY_CALL_LIMIT) throw new ApiError(429, "ai_daily_cap", "ai.error.daily_cap");
}

/** After checking the cap in the same transaction, record the call before awaiting AI. */
export function recordAiCall(db: Database, accountId: number, groupId: string | null, kind: CallKind, time: Date): void {
  db.query("INSERT INTO ai_calls (account_id, group_id, kind, created_at) VALUES ($accountId, $groupId, $kind, $timestamp)")
    .run({ accountId, groupId, kind, timestamp: time.toISOString() });
}

export async function runAiCall<T>(c: Context<AppEnv>, kind: CallKind, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  // Bun's default connection idle timeout is shorter than the AI deadline.
  if (c.env) getBunServer<Bun.Server<unknown>>(c)?.timeout?.(c.req.raw, Math.ceil(AI_TIMEOUT_MS / 1_000) + 5);
  const started = performance.now();
  let outcome: AiErrorKind | "ok" = "ok";
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AiError("timeout", "AI call timed out."));
      controller.abort();
    }, AI_TIMEOUT_MS);
  });
  try {
    // Stop waiting even if the provider is slow to honor the abort signal.
    return await Promise.race([call(controller.signal), timeout]);
  } catch (error) {
    outcome = error instanceof AiError ? error.kind : "upstream";
    throw aiError(outcome);
  } finally {
    clearTimeout(timer);
    if (c.var.deps.config.nodeEnv !== "test") {
      console.log(`[ai] kind=${kind} outcome=${outcome} durationMs=${Math.round(performance.now() - started)}`);
    }
  }
}
