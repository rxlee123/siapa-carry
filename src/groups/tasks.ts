import type { Database } from "bun:sqlite";
import { ApiError } from "../http/errors.ts";

export const TASK_LIMIT = 40;
export const TASK_EFFORT_VALUES = [1, 2, 3, 5, 8] as const;
export const TASK_STATUSES = ["open", "proposed", "claimed", "done"] as const;
export type TaskStatus = typeof TASK_STATUSES[number];
export type Task = {
  id: number;
  position: number;
  title: string;
  description: string;
  effort: typeof TASK_EFFORT_VALUES[number];
  status: TaskStatus;
  holderMemberId: number | null;
  evidenceUrl: string | null;
  doneAt: string | null;
  updatedAt: string;
};
export type TaskRecord = Task & { groupId: string };
export const MEMBER_TASK_TRANSITIONS = {
  claim: { from: "open", to: "claimed", kind: "task_claimed" },
  release: { from: "claimed", to: "open", kind: "task_released" },
  accept: { from: "proposed", to: "claimed", kind: "task_accepted" },
  decline: { from: "proposed", to: "open", kind: "task_declined" },
  finish: { from: "claimed", to: "done", kind: "task_finished" },
  reopen: { from: "done", to: "claimed", kind: "task_reopened" },
} as const satisfies Record<string, { from: TaskStatus; to: TaskStatus; kind: TaskEventKind }>;
export type MemberTaskAction = keyof typeof MEMBER_TASK_TRANSITIONS;

export function availableTaskActions(task: Task, memberId: number | null): MemberTaskAction[] {
  if (memberId === null) return [];
  return (Object.keys(MEMBER_TASK_TRANSITIONS) as MemberTaskAction[]).filter((action) =>
    task.status === MEMBER_TASK_TRANSITIONS[action].from && (action === "claim" || task.holderMemberId === memberId));
}

export type TaskEventKind = `task_${
  "created" | "updated" | "reordered" | "deleted" | "claimed" | "released" |
  "accepted" | "declined" | "finished" | "reopened" | "assigned" | "evidence_updated"
}`;

const taskColumns = `id, position, title, description, effort, status, holder_member_id AS holderMemberId,
                     evidence_url AS evidenceUrl, done_at AS doneAt, updated_at AS updatedAt`;

export function listTasks(db: Database, groupId: string): Task[] {
  return db.query<Task, { groupId: string }>(
    `SELECT ${taskColumns} FROM tasks WHERE group_id = $groupId ORDER BY position, id`,
  ).all({ groupId });
}

export function getTask(db: Database, id: number): TaskRecord {
  const task = db.query<TaskRecord, { id: number }>(
    `SELECT ${taskColumns}, group_id AS groupId FROM tasks WHERE id = $id`,
  ).get({ id });
  if (!task) throw new ApiError(404, "not_found", "error.not_found");
  return task;
}

// Run inside the same transaction as the mutation. In particular delete events
// are inserted before deleting the Task, so SQLite can clear their task_id.
export function logTaskEvent(
  db: Database, groupId: string, memberId: number, kind: TaskEventKind, now: string,
  before: Task | null, after: Task | null,
) {
  const task = after ?? before;
  if (!task) throw new Error("A Task event needs a before or after value");
  // Keep the Group ID in its own column and record Evidence presence, not the URL.
  const snapshot = ({ id, position, title, description, effort, status, holderMemberId, evidenceUrl, doneAt, updatedAt }: Task) =>
    ({ id, position, title, description, effort, status, holderMemberId, hasEvidence: evidenceUrl !== null, doneAt, updatedAt });
  const detail = JSON.stringify({ before: before && snapshot(before), after: after && snapshot(after) });
  db.query(
    `INSERT INTO events (group_id, member_id, task_id, kind, detail, created_at)
     VALUES ($groupId, $memberId, $taskId, $kind, $detail, $now)`,
  ).run({ groupId, memberId, taskId: task.id, kind, detail, now });
}

export function returnMemberTasksToOpen(db: Database, groupId: string, holderId: number, leaderId: number, now: string) {
  for (const before of listTasks(db, groupId)) {
    if (before.holderMemberId !== holderId) continue;
    const { changes } = db.query(
      `UPDATE tasks SET status = 'open', holder_member_id = NULL, done_at = NULL,
                        evidence_url = NULL, updated_at = $now
       WHERE id = $id AND status = $status AND holder_member_id = $holderId`,
    ).run({ id: before.id, status: before.status, holderId, now });
    if (changes === 1) logTaskEvent(db, groupId, leaderId, "task_released", now, before, getTask(db, before.id));
  }
}
