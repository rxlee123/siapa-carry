import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { readGroupAccess } from "../auth/group-access.ts";
import {
  deleteTaskEvidenceFiles, detectEvidenceMime, getEvidenceFile, isInlineEvidenceMime,
  MAX_EVIDENCE_BYTES, sanitizeFilename, saveEvidenceFile, unsupportedEvidenceFile,
} from "../groups/evidence-files.ts";
import { normalizeEvidenceUrl } from "../groups/evidence.ts";
import {
  getTask, listTasks, logTaskEvent, MEMBER_TASK_TRANSITIONS, TASK_EFFORT_VALUES, TASK_LIMIT, TASK_STATUSES,
  type MemberTaskAction, type TaskEventKind, type TaskRecord, type TaskStatus,
} from "../groups/tasks.ts";
import { ApiError } from "../http/errors.ts";
import { intParam, readJson, requireJson } from "../http/validate.ts";
import type { AppEnv } from "../types.ts";

const fields = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300),
  effort: z.literal(TASK_EFFORT_VALUES),
});
const createSchema = fields.extend({ description: fields.shape.description.default("") });
const patchSchema = fields.extend({ position: z.int().min(0) }).partial()
  .refine((patch) => Object.keys(patch).length > 0);
const fieldKeys = {
  title: "task.title", description: "task.description", effort: "task.effort", position: "task.position",
  status: "task.status", holderMemberId: "task.holder_field", evidenceUrl: "task.evidence",
};
const invalidHolder = () => new ApiError(400, "invalid", "error.invalid_task_holder");
const finishSchema = z.object({ evidenceUrl: z.unknown().optional() });
const editEvidenceSchema = z.strictObject({ evidenceUrl: z.unknown() });
const assignSchema = z.object({
  status: z.enum(TASK_STATUSES),
  holderMemberId: z.int().positive().nullish(),
});

const invalidTransition = (action: string) => action === "claim"
  ? new ApiError(409, "task_already_claimed", "error.task_already_claimed")
  : new ApiError(409, "invalid_task_transition", "error.invalid_task_transition");

export const evidenceFileRoute = new Hono<AppEnv>();

evidenceFileRoute.get("/evidence/:token", (c) => {
  const file = getEvidenceFile(c.var.deps.db, c.req.param("token"));
  if (!file) throw new ApiError(404, "not_found", "error.not_found");
  const disposition = isInlineEvidenceMime(file.mimeType) ? "inline" : "attachment";
  return new Response(new Uint8Array(file.data), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `${disposition}; filename="${file.filename}"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
});

export const taskRoutes = new Hono<AppEnv>();

const MAX_EVIDENCE_REQUEST_BYTES = MAX_EVIDENCE_BYTES + 64 * 1024;

taskRoutes.post("/api/groups/:id/tasks", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const groupId = c.req.param("id");
  access.requireLeader(groupId);
  requireJson(c);
  const fields = await readJson(c, createSchema, fieldKeys);
  const id = db.transaction(() => {
    const { leaderId } = access.requireLeader(groupId);
    const { count, position } = db.query<{ count: number; position: number }, { groupId: string }>(
      "SELECT COUNT(*) AS count, COALESCE(MAX(position) + 1, 0) AS position FROM tasks WHERE group_id = $groupId",
    ).get({ groupId })!;
    if (count >= TASK_LIMIT) throw new ApiError(400, "task_limit_reached", "error.task_limit_reached");
    const timestamp = now().toISOString();
    const { id } = db.query<{ id: number }, typeof fields & { groupId: string; position: number; now: string }>(
      `INSERT INTO tasks (group_id, position, title, description, effort, created_at, updated_at)
       VALUES ($groupId, $position, $title, $description, $effort, $now, $now) RETURNING id`,
    ).get({ groupId, position, ...fields, now: timestamp })!;
    logTaskEvent(db, groupId, leaderId, "task_created", timestamp, null, getTask(db, id));
    return id;
  }).immediate();
  return c.json({ id }, 201);
});

taskRoutes.patch("/api/tasks/:id", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = intParam(c, "id");
  access.requireLeader(access.requireTask(id).groupId);
  requireJson(c);
  const patch = await readJson(c, patchSchema, fieldKeys);
  db.transaction(() => {
    const before = access.requireTask(id);
    const { groupId } = before;
    const { leaderId } = access.requireLeader(groupId);
    const { title = before.title, description = before.description, effort = before.effort, position } = patch;
    const timestamp = now().toISOString();
    if (position !== undefined) {
      const siblings = listTasks(db, groupId).filter((task) => task.id !== id);
      if (position > siblings.length) throw new ApiError(400, "invalid", "error.invalid_field", { field: c.var.t(fieldKeys.position) });
      siblings.splice(position, 0, before);
      const shift = db.query("UPDATE tasks SET position = $position, updated_at = $now WHERE id = $id");
      siblings.forEach((task, index) => {
        if (task.position !== index) shift.run({ id: task.id, position: index, now: timestamp });
      });
    }
    db.query(
      "UPDATE tasks SET title = $title, description = $description, effort = $effort, updated_at = $now WHERE id = $id",
    ).run({ id, title, description, effort, now: timestamp });
    const kind = Object.keys(patch).length === 1 && position !== undefined ? "task_reordered" : "task_updated";
    logTaskEvent(db, groupId, leaderId, kind, timestamp, before, getTask(db, id));
  }).immediate();
  return c.json({ ok: true });
});

taskRoutes.post("/api/tasks/:id/evidence-file", async (c, next) => {
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "multipart/form-data") throw new ApiError(415, "bad_content_type", "error.bad_content_type");
  await next();
}, bodyLimit({ maxSize: MAX_EVIDENCE_REQUEST_BYTES }), async (c) => {
  const access = await readGroupAccess(c);
  const { db, now, config } = c.var.deps;
  const id = intParam(c, "id");
  const task = access.requireTask(id);
  const notHolder = new ApiError(403, "not_task_holder", "error.not_task_holder");
  const actor = access.requireMember(task.groupId, notHolder);
  if (task.status === "claimed") {
    if (actor.id !== task.holderMemberId) throw notHolder;
  } else if (task.status === "done") {
    if (actor.id !== task.holderMemberId && actor.role !== "leader") throw notHolder;
  } else {
    throw invalidTransition("evidence");
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiError(400, "bad_request", "error.bad_request");
  }
  const parts: unknown[] = [...form.values()];
  const files = parts.filter((value): value is File => value instanceof File);
  const file = files[0];
  if (!file || files.length !== 1 || file.size === 0) throw unsupportedEvidenceFile();
  if (file.size > MAX_EVIDENCE_BYTES) throw new ApiError(413, "payload_too_large", "error.payload_too_large");

  const data = new Uint8Array(await file.arrayBuffer());
  const filename = sanitizeFilename(file.name);
  const mimeType = detectEvidenceMime(filename, data);
  if (!mimeType) throw unsupportedEvidenceFile();

  const token = saveEvidenceFile(db, {
    groupId: task.groupId,
    taskId: id,
    filename,
    mimeType,
    data,
    now: now().toISOString(),
  });
  return c.json({ url: `${config.publicUrl}/evidence/${token}`, filename }, 201);
});

taskRoutes.patch("/api/tasks/:id/evidence", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = intParam(c, "id");

  function requireEvidenceEditor(task: TaskRecord) {
    const error = new ApiError(403, "not_task_holder", "error.not_task_holder");
    const actor = access.requireMember(task.groupId, error);
    if (actor.id !== task.holderMemberId && actor.role !== "leader") throw error;
    if (task.status !== "done") throw invalidTransition("evidence");
    return actor.id;
  }

  requireEvidenceEditor(access.requireTask(id));
  requireJson(c);
  const body = await readJson(c, editEvidenceSchema, fieldKeys);
  const evidenceUrl = normalizeEvidenceUrl(body.evidenceUrl);
  db.transaction(() => {
    const before = access.requireTask(id);
    const actorId = requireEvidenceEditor(before);
    if (before.evidenceUrl === evidenceUrl) return;
    const timestamp = now().toISOString();
    db.query("UPDATE tasks SET evidence_url = $evidenceUrl, updated_at = $now WHERE id = $id")
      .run({ id, evidenceUrl, now: timestamp });
    deleteTaskEvidenceFiles(db, id, evidenceUrl);
    logTaskEvent(db, before.groupId, actorId, "task_evidence_updated", timestamp, before, getTask(db, id));
  }).immediate();
  return c.json({ ok: true });
});

taskRoutes.delete("/api/tasks/:id", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = intParam(c, "id");
  db.transaction(() => {
    const before = access.requireTask(id);
    const { groupId } = before;
    const { leaderId } = access.requireLeader(groupId);
    const timestamp = now().toISOString();
    logTaskEvent(db, groupId, leaderId, "task_deleted", timestamp, before, null);
    db.query("DELETE FROM tasks WHERE id = $id").run({ id });
    const shift = db.query("UPDATE tasks SET position = $position, updated_at = $now WHERE id = $id");
    listTasks(db, groupId).forEach((task, position) => {
      if (task.position !== position) shift.run({ id: task.id, position, now: timestamp });
    });
  }).immediate();
  return c.json({ ok: true });
});

taskRoutes.post("/api/tasks/:id/:action", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = intParam(c, "id");
  const { groupId } = access.requireTask(id);
  const action = c.req.param("action");
  const isMemberAction = (value: string): value is MemberTaskAction => Object.hasOwn(MEMBER_TASK_TRANSITIONS, value);
  if (action !== "assign" && !isMemberAction(action)) throw new ApiError(404, "not_found", "error.not_found");

  function requireActor(groupId: string) {
    const actor = access.requireMember(groupId);
    if (action === "assign" && actor.role !== "leader") throw new ApiError(403, "leader_only", "error.leader_only");
    return actor.id;
  }

  requireActor(groupId);
  requireJson(c);
  const command = action === "assign"
    ? { action, assignment: await readJson(c, assignSchema, fieldKeys) } as const
    : { action, finish: action === "finish" ? await readJson(c, finishSchema, fieldKeys) : null } as const;

  db.transaction(() => {
    const before = access.requireTask(id);
    const { groupId } = before;
    const actorId = requireActor(groupId);
    const timestamp = now().toISOString();
    let status: TaskStatus;
    let holderMemberId: number | null;
    let expectedStatus: TaskStatus;
    let expectedHolder: number | null;
    let kind: TaskEventKind;
    if (command.action === "assign") {
      status = command.assignment.status;
      holderMemberId = command.assignment.holderMemberId ?? null;
      if (status === "open") {
        if (holderMemberId !== null) throw invalidHolder();
      } else if (holderMemberId === null || !db.query(
        "SELECT 1 FROM members WHERE id = $holderMemberId AND group_id = $groupId AND removed_at IS NULL",
      ).get({ holderMemberId, groupId })) {
        throw invalidHolder();
      }
      expectedStatus = before.status;
      expectedHolder = before.holderMemberId;
      kind = "task_assigned";
    } else {
      const transition = MEMBER_TASK_TRANSITIONS[command.action];
      expectedHolder = command.action === "claim" ? null : actorId;
      if (expectedHolder !== null && before.holderMemberId !== null && before.holderMemberId !== expectedHolder) {
        throw new ApiError(403, "not_task_holder", "error.not_task_holder");
      }
      if (before.status !== transition.from) throw invalidTransition(command.action);
      expectedStatus = transition.from;
      status = transition.to;
      holderMemberId = status === "open" ? null : actorId;
      kind = transition.kind;
    }
    let evidenceUrl = holderMemberId !== null && holderMemberId === before.holderMemberId ? before.evidenceUrl : null;
    if (command.action !== "assign" && command.finish?.evidenceUrl !== undefined) {
      evidenceUrl = normalizeEvidenceUrl(command.finish.evidenceUrl);
    }
    const doneAt = status === "done" ? before.doneAt ?? timestamp : null;
    const result = db.query(
      `UPDATE tasks SET status = $status, holder_member_id = $holderMemberId, done_at = $doneAt,
                        evidence_url = $evidenceUrl, updated_at = $now
       WHERE id = $id AND status = $expectedStatus AND holder_member_id IS $expectedHolder`,
    ).run({ id, status, holderMemberId, doneAt, evidenceUrl, now: timestamp, expectedStatus, expectedHolder });
    if (result.changes !== 1) throw invalidTransition(action);
    deleteTaskEvidenceFiles(db, id, evidenceUrl);
    logTaskEvent(db, groupId, actorId, kind, timestamp, before, getTask(db, id));
  }).immediate();
  return c.json({ ok: true });
});
