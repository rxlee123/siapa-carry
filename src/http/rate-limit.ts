import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "hono/bun";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "../types.ts";

/**
 * The visitor's IP address, used only as a rate-limit key and never stored.
 * With `TRUST_PROXY=1` (behind Caddy or Santai's proxy) it is the last entry of
 * X-Forwarded-For, which the nearest proxy appended.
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
 * A fixed-window counter kept in memory, per process. Restarting the server
 * resets every limit, which is acceptable at this size.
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
 * Each call makes its own limiter, so create it once at module level.
 */
export function rateLimit(options: { name: string; limit: number; windowMs: number }): MiddlewareHandler<AppEnv> {
  const limiter = new RateLimiter(options.limit, options.windowMs);
  return async (c, next) => {
    if (!limiter.hit(`${options.name}:${clientIp(c)}`)) {
      throw new ApiError(429, "rate_limited", "error.rate_limited");
    }
    await next();
  };
}
