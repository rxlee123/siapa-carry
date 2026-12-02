import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { requireAccount } from "../auth/session.ts";
import { getGroup, isSampleGroup, logGroupEvent, MAX_REDRAFTS, readDraftHistory, requireGroupLeader } from "../groups/store.ts";
import { TASK_LIMIT } from "../groups/tasks.ts";
import { ApiError } from "../http/errors.ts";
import { clientIp, RateLimiter } from "../http/rate-limit.ts";
import { requireJson } from "../http/validate.ts";
import type { AppEnv } from "../types.ts";
import { aiError, recordAiCall, requireAiCallRoom, runAiCall } from "./ai-call.ts";

const sampleError = () => new ApiError(403, "sample_group", "ai.error.sample_group");
const redraftCapError = () => new ApiError(429, "ai_redraft_cap", "ai.error.redraft_cap");

function taskRoom(db: Database, groupId: string, redraft: boolean) {
  const { count, position } = db.query<{ count: number; position: number }, { groupId: string; redraft: number }>(
    `SELECT COUNT(*) AS count, COALESCE(MAX(position) + 1, 0) AS position FROM tasks
     WHERE group_id = $groupId AND ($redraft = 0 OR status <> 'open')`,
  ).get({ groupId, redraft: Number(redraft) })!;
  if (count >= TASK_LIMIT) throw new ApiError(400, "task_limit_reached", "error.task_limit_reached");
  return { remaining: TASK_LIMIT - count, position };
}

export function createDraftRoutes() {
  const routes = new Hono<AppEnv>();
  const ipLimit = new RateLimiter(30, 60 * 60_000);
  // Prevent concurrent drafts for one Group without holding a SQLite lock during the AI call.
  const drafting = new Set<string>();

  routes.post("/api/groups/:id/draft", async (c) => {
    const { deps: { db, ai, now }, locale } = c.var;
    const groupId = c.req.param("id");
    if (isSampleGroup(db, groupId)) throw sampleError();
    const { id: accountId } = requireAccount(c);
    const { group } = requireGroupLeader(db, groupId, accountId);
    if (group.isSample) throw sampleError();
    requireJson(c);
    if (!group.brief.trim()) throw new ApiError(400, "brief_required", "ai.error.brief_required");
    if (!ai.available) throw aiError("unavailable");
    if (drafting.has(groupId)) throw new ApiError(409, "ai_in_progress", "ai.error.in_progress");

    const time = now();
    const memberCount = db.transaction(() => {
      if (getGroup(db, groupId).isSample) throw sampleError();
      requireAiCallRoom(db, accountId, time);
      const history = readDraftHistory(db, groupId);
      if (history.redraftsUsed >= MAX_REDRAFTS) throw redraftCapError();
      const redraft = Boolean(history.isRedraft);
      taskRoom(db, groupId, redraft);
      if (!ipLimit.hit(clientIp(c), time.getTime())) throw aiError("rate_limited");
      const { memberCount } = db.query<{ memberCount: number }, { groupId: string }>(
        "SELECT COUNT(*) AS memberCount FROM members WHERE group_id = $groupId AND removed_at IS NULL",
      ).get({ groupId })!;
      recordAiCall(db, accountId, groupId, "draft", time);
      return memberCount;
    }).immediate();

    drafting.add(groupId);
    try {
      const tasks = await runAiCall(c, "draft", (signal) =>
        ai.draftTasks({ brief: group.brief, dueDate: group.dueDate, memberCount, locale }, signal));

      const result = db.transaction(() => {
        const { group: current, leaderId } = requireGroupLeader(db, groupId, accountId);
        if (current.isSample) throw sampleError();
        const history = readDraftHistory(db, groupId);
        if (history.redraftsUsed >= MAX_REDRAFTS) throw redraftCapError();
        const redraft = Boolean(history.isRedraft);
        const savedAt = now().toISOString();
        // Members may have changed Task statuses or added Tasks while the AI call was running.
        const { remaining, position } = taskRoom(db, groupId, redraft);
        const added = tasks.slice(0, remaining);
        // Don't reuse deleted Task IDs: a Member may still have those Tasks on their screen.
        const { nextId } = db.query<{ nextId: number }, []>("SELECT COALESCE(MAX(id) + 1, 1) AS nextId FROM tasks").get()!;
        if (redraft) db.query("DELETE FROM tasks WHERE group_id = $groupId AND status = 'open'").run({ groupId });
        const insert = db.query(
          `INSERT INTO tasks (id, group_id, position, title, description, effort, status, holder_member_id, created_at, updated_at)
           VALUES ($id, $groupId, $position, $title, $description, $effort, 'open', NULL, $savedAt, $savedAt)`,
        );
        added.forEach((task, index) => insert.run({ ...task, id: nextId + index, groupId, position: position + index, savedAt }));
        if (redraft) db.query("UPDATE groups SET redrafts_used = redrafts_used + 1, updated_at = $savedAt WHERE id = $groupId")
          .run({ groupId, savedAt });
        logGroupEvent(db, groupId, leaderId, "tasks_drafted", savedAt, JSON.stringify({ count: added.length, redraft }));
        return { count: added.length, redraft };
      }).immediate();
      return c.json(result);
    } finally {
      drafting.delete(groupId);
    }
  });
  return routes;
}
