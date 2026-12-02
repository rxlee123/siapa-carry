import type { Context } from "hono";
import { getGroup, type Group } from "../groups/store.ts";
import { getTask } from "../groups/tasks.ts";
import { ApiError } from "../http/errors.ts";
import type { AppEnv } from "../types.ts";
import { isSampleSessionForGroup, readSampleSession } from "./sample-session.ts";
import { requireAccount } from "./session.ts";

type GroupActor = { id: number; role: "leader" | "member" };

/** Resolve authorization against the actual Group on each check, including inside write transactions. */
export async function readGroupAccess(c: Context<AppEnv>) {
  const { deps, account } = c.var;
  const sample = await readSampleSession(c);
  const requestedActor = c.req.path.startsWith("/api/") ? c.req.header("X-Sample-Member") : c.req.query("as");

  function resolve(group: Group) {
    const canActAsSample = isSampleSessionForGroup(deps, sample, group);
    let actor: GroupActor | null = null;
    if (canActAsSample) {
      const id = requestedActor === undefined ? sample.leaderMemberId : Number(requestedActor);
      if (Number.isSafeInteger(id) && (requestedActor === undefined || /^[1-9][0-9]*$/.test(requestedActor))) {
        actor = deps.db.query<GroupActor, { groupId: string; id: number }>(
          `SELECT id, role FROM members WHERE group_id = $groupId AND id = $id
           AND account_id IS NULL AND sample_name IS NOT NULL AND removed_at IS NULL`,
        ).get({ groupId: group.id, id });
      }
      if (!actor) throw new ApiError(403, "invalid_sample_member", "error.invalid_sample_member");
    } else if (account) {
      actor = deps.db.query<GroupActor, { groupId: string; accountId: number }>(
        `SELECT id, role FROM members WHERE group_id = $groupId AND account_id = $accountId AND removed_at IS NULL`,
      ).get({ groupId: group.id, accountId: account.id });
    }
    return { actor, canActAsSample, signedIn: account !== null };
  }

  // Preserve the sign-in requirement without treating a Sample session as an account session.
  function checkCredentials(groupId: string) {
    if (sample?.groupId !== groupId) requireAccount(c);
  }

  function forMutation(groupId: string) {
    checkCredentials(groupId);
    const group = getGroup(deps.db, groupId);
    const { actor, canActAsSample } = resolve(group);
    if (!canActAsSample) requireAccount(c);
    return { group, actor };
  }

  return {
    resolve,
    requireTask(id: number) {
      // Match the sign-in error for both unknown Tasks and Tasks outside this visitor's Sample Group.
      if (!account && (!sample || !deps.db.query("SELECT 1 FROM tasks WHERE id = $id AND group_id = $groupId")
        .get({ id, groupId: sample.groupId }))) requireAccount(c);
      return getTask(deps.db, id);
    },
    requireLeader(groupId: string) {
      const { group, actor } = forMutation(groupId);
      if (actor?.role !== "leader") throw new ApiError(403, "leader_only", "error.leader_only");
      return { group, leaderId: actor.id };
    },
    requireMember(groupId: string, error = new ApiError(403, "not_a_member", "error.not_a_member")) {
      const { actor } = forMutation(groupId);
      if (!actor) throw error;
      return actor;
    },
  };
}
