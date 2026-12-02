import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "hono/bun";
import type { AppEnv } from "../types.ts";

/**
 * The visitor's IP address, used only as an in-memory rate-limit key. It is
 * never persisted or logged. With `TRUST_PROXY=1` (behind a reverse proxy such as
 * Caddy) it is the last entry of X-Forwarded-For, which the nearest proxy appended.
 */
export function clientIp(c: Context<AppEnv>): string {
  if (c.get("deps").config.trustProxy) {
    const forwarded = c.req.header("x-forwarded-for");
    const last = forwarded?.split(",").pop()?.trim();
    if (last) return last;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown"; // app.request() in tests has no socket
  }
}

type Bucket = { count: number; resetAt: number };

/**
 * A fixed-window counter kept in memory. Restarting the server resets every
 * limit, which is acceptable at this size.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  /** Counts one hit for `key`. Returns false when the key is over its limit. */
  hit(key: string, now = Date.now()): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.buckets.size > 10_000) this.sweep(now);
      return true;
    }
    bucket.count += 1;
    return bucket.count <= this.limit;
  }

  private sweep(now: number): void {
    for (const [key, bucket] of this.buckets) if (bucket.resetAt <= now) this.buckets.delete(key);
  }
}

/**
 * Middleware that limits requests per client IP.
 *
 *   const uploads = rateLimit({ name: "uploads", limit: 10, windowMs: 60 * 60_000 });
 *   routes.post("/api/briefs/extract", uploads, handler);
 *
 * Each call makes its own limiter. Create it once in an app or route factory,
 * not at module level, so apps sharing a process don't share rate limits.
 */
export function rateLimit(options: { name: string; limit: number; windowMs: number }): MiddlewareHandler<AppEnv> {
  const limiter = new RateLimiter(options.limit, options.windowMs);
  return async (c, next) => {
    if (!limiter.hit(`${options.name}:${clientIp(c)}`, c.var.deps.now().getTime())) {
      return c.json({ error: { code: "rate_limited", message: c.var.t("error.rate_limited") } }, 429);
    }
    await next();
  };
}
