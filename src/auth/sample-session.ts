import type { Context } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { z } from "zod";
import type { Group } from "../groups/store.ts";
import { GROUP_ID_PATTERN } from "../ids.ts";
import type { AppEnv, Deps } from "../types.ts";
import { isSecure } from "./session.ts";

const MAX_AGE = 24 * 60 * 60;
const sessionSchema = z.strictObject({
  groupId: z.string().regex(GROUP_ID_PATTERN),
  leaderMemberId: z.int().positive(),
  exp: z.int().positive(),
});
export type SampleSession = z.infer<typeof sessionSchema>;

function cookieName(deps: Deps) {
  return isSecure(deps) ? "__Host-sc_sample" : "sc_sample";
}

export async function startSampleSession(c: Context<AppEnv>, groupId: string, leaderMemberId: number, now: Date) {
  const deps = c.var.deps;
  const session: SampleSession = { groupId, leaderMemberId, exp: now.getTime() + MAX_AGE * 1000 };
  const value = Buffer.from(JSON.stringify(session)).toString("base64url");
  // Hono signs with HMAC-SHA256, as for the OAuth attempt cookies.
  await setSignedCookie(c, cookieName(deps), value, deps.config.cookieSecret, {
    path: "/", httpOnly: true, sameSite: "Lax", secure: isSecure(deps), maxAge: MAX_AGE,
  });
}

/** A signed token is only a candidate credential until checked against a Group. */
export async function readSampleSession(c: Context<AppEnv>): Promise<SampleSession | null> {
  const deps = c.var.deps;
  try {
    const signed = await getSignedCookie(c, deps.config.cookieSecret, cookieName(deps));
    if (!signed) return null;
    const session = sessionSchema.parse(JSON.parse(Buffer.from(signed, "base64url").toString("utf8")));
    return session.exp > deps.now().getTime() ? session : null;
  } catch {
    return null;
  }
}

/** Check scope and the active Sample Group Leader against the DB before granting any rights. */
export function isSampleSessionForGroup(deps: Deps, session: SampleSession | null, group: Group): session is SampleSession {
  if (!group.isSample || session?.groupId !== group.id || session.exp <= deps.now().getTime()) return false;
  return Boolean(deps.db.query(
    `SELECT 1 FROM members WHERE id = $id AND group_id = $groupId AND role = 'leader'
     AND account_id IS NULL AND sample_name IS NOT NULL AND removed_at IS NULL`,
  ).get({ id: session.leaderMemberId, groupId: group.id }));
}
