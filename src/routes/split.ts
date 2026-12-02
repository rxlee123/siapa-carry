import { Hono } from "hono";
import { readGroupAccess } from "../auth/group-access.ts";
import { logGroupEvent, readGroupState } from "../groups/store.ts";
import { ApiError } from "../http/errors.ts";
import { requireJson } from "../http/validate.ts";
import { split, type SplitMember, type SplitTask } from "../split.ts";
import type { AppEnv } from "../types.ts";

export const splitRoutes = new Hono<AppEnv>();

splitRoutes.post("/api/groups/:id/split", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const groupId = c.req.param("id");
  const result = db.transaction(() => {
    const { group, leaderId } = access.requireLeader(groupId);
    requireJson(c);
    const members = db.query<Pick<SplitMember, "id" | "joinedAt">, { groupId: string }>(
      `SELECT id, joined_at AS joinedAt FROM members
       WHERE group_id = $groupId AND removed_at IS NULL
         AND (account_id IS NOT NULL OR sample_name IS NOT NULL)
       ORDER BY joined_at, id`,
    ).all({ groupId });
    if (members.length < 2) throw new ApiError(400, "split_needs_members", "error.split_needs_members");

    const timestamp = now().toISOString();
    // Evidence from an earlier Claim must not carry over to a new holder.
    db.query(
      `UPDATE tasks SET status = 'open', holder_member_id = NULL, evidence_url = NULL, updated_at = $now
       WHERE group_id = $groupId AND status = 'proposed'`,
    ).run({ groupId, now: timestamp });
    const openTasks = db.query<SplitTask, { groupId: string }>(
      `SELECT id, effort, position FROM tasks
       WHERE group_id = $groupId AND status = 'open' ORDER BY position, id`,
    ).all({ groupId });
    if (openTasks.length === 0) throw new ApiError(400, "split_no_open_tasks", "error.split_no_open_tasks");

    const committed = db.query<Pick<SplitMember, "committedEffort" | "committedCount"> & { memberId: number }, { groupId: string }>(
      `SELECT holder_member_id AS memberId, SUM(effort) AS committedEffort, COUNT(*) AS committedCount
       FROM tasks WHERE group_id = $groupId AND status IN ('claimed', 'done') GROUP BY holder_member_id`,
    ).all({ groupId });
    const byMember = new Map(committed.map(({ memberId, committedEffort, committedCount }) =>
      [memberId, { committedEffort, committedCount }]));
    const { proposals, totals } = split(members.map((member) => ({
      ...member, ...(byMember.get(member.id) ?? { committedEffort: 0, committedCount: 0 }),
    })), openTasks);

    const propose = db.query(
      `UPDATE tasks SET status = 'proposed', holder_member_id = $memberId, updated_at = $now
       WHERE group_id = $groupId AND id = $taskId`,
    );
    for (const proposal of proposals) propose.run({ groupId, ...proposal, now: timestamp });
    logGroupEvent(db, groupId, leaderId, "split", timestamp, JSON.stringify({ proposedCount: proposals.length, totals }));
    const identity = { memberId: leaderId, signedIn: c.var.account !== null };
    return { proposals, totals, state: readGroupState(db, group, identity, c.var.t, !group.isSample && c.var.deps.ai.available, c.var.deps.config.publicUrl) };
  }).immediate();
  return c.json(result);
});
