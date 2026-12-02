import { Hono } from "hono";
import { z } from "zod";
import { readGroupAccess } from "../auth/group-access.ts";
import { redirectToLogin, requireAccount } from "../auth/session.ts";
import { getGroup, groupNotFound, isSampleGroup, listAccountGroups, logGroupEvent, readGroupState } from "../groups/store.ts";
import { returnMemberTasksToOpen } from "../groups/tasks.ts";
import { ApiError } from "../http/errors.ts";
import { intParam, readJson, requireJson } from "../http/validate.ts";
import { randomToken } from "../ids.ts";
import { GroupPage, NewGroupPage } from "../pages/groups.tsx";
import { MyGroupsPage } from "../pages/my-groups.tsx";
import type { AppEnv } from "../types.ts";
import { MAX_BRIEF_LENGTH } from "./briefs.ts";

const GROUP_MEMBER_LIMIT = 12;
const fields = z.object({
  title: z.string().trim().min(1).max(80),
  dueDate: z.iso.date().refine((date) => !date.startsWith("0000")),
  brief: z.string().max(MAX_BRIEF_LENGTH),
});
const newGroupSchema = fields.extend({ brief: fields.shape.brief.default("") });
const updateGroupSchema = fields.partial().refine((fields) => Object.keys(fields).length > 0);
const confirmationSchema = z.object({ confirmTitle: z.unknown().optional() });

export const groupRoutes = new Hono<AppEnv>();

groupRoutes.get("/groups", (c) => {
  const { account, deps, locale, t } = c.var;
  if (!account) return redirectToLogin(c);
  const groups = listAccountGroups(deps.db, account.id);
  return c.html(<MyGroupsPage account={account} locale={locale} t={t} groups={groups} />);
});

groupRoutes.get("/new", (c) => {
  const { account, deps, locale, t } = c.var;
  if (!account) return redirectToLogin(c);
  return c.html(<NewGroupPage account={account} locale={locale} t={t} aiAvailable={deps.ai.available} />);
});

groupRoutes.get("/g/:id", async (c) => {
  const { account, deps, locale, t } = c.var;
  const access = await readGroupAccess(c);
  const group = getGroup(deps.db, c.req.param("id"));
  const { actor, signedIn, canActAsSample } = access.resolve(group);
  const state = readGroupState(deps.db, group, { memberId: actor?.id ?? null, signedIn }, t, !group.isSample && deps.ai.available, deps.config.publicUrl);
  const groupUrl = new URL("/g/" + group.id, deps.config.publicUrl).href;
  return c.html(<GroupPage account={account} locale={locale} t={t} state={state} groupUrl={groupUrl} canActAsSample={canActAsSample} />);
});

groupRoutes.get("/api/groups/:id/state", async (c) => {
  const { deps, t } = c.var;
  const access = await readGroupAccess(c);
  const group = getGroup(deps.db, c.req.param("id"));
  const { actor, signedIn } = access.resolve(group);
  return c.json(readGroupState(deps.db, group, { memberId: actor?.id ?? null, signedIn }, t, !group.isSample && deps.ai.available, deps.config.publicUrl));
});

groupRoutes.post("/api/groups", async (c) => {
  const { id: accountId } = requireAccount(c);
  requireJson(c);
  const fields = await readJson(c, newGroupSchema);
  const { db, now } = c.var.deps;
  const id = randomToken(16);
  const timestamp = now().toISOString();
  db.transaction(() => {
    db.query(
      `INSERT INTO groups (id, title, due_date, brief, created_at, updated_at)
       VALUES ($id, $title, $dueDate, $brief, $now, $now)`,
    ).run({ id, ...fields, now: timestamp });
    const leader = db.query<{ id: number }, { id: string; accountId: number; now: string }>(
      `INSERT INTO members (group_id, account_id, role, joined_at)
       VALUES ($id, $accountId, 'leader', $now) RETURNING id`,
    ).get({ id, accountId, now: timestamp })!;
    logGroupEvent(db, id, leader.id, "group_created", timestamp);
  })();
  return c.json({ id }, 201, { Location: "/g/" + id });
});

groupRoutes.post("/api/groups/:id/join", (c) => {
  const { db, now } = c.var.deps;
  const id = c.req.param("id");
  const sampleError = () => new ApiError(403, "sample_group", "error.sample_group");
  if (isSampleGroup(db, id)) throw sampleError();
  const { id: accountId } = requireAccount(c);
  const memberId = db.transaction(() => {
    if (getGroup(db, id).isSample) throw sampleError();
    const member = db.query<{ id: number; removedAt: string | null }, { id: string; accountId: number }>(
      "SELECT id, removed_at AS removedAt FROM members WHERE group_id = $id AND account_id = $accountId",
    ).get({ id, accountId });
    if (member && member.removedAt === null) return member.id;
    const { count } = db.query<{ count: number }, { id: string }>(
      "SELECT COUNT(*) AS count FROM members WHERE group_id = $id AND removed_at IS NULL",
    ).get({ id })!;
    if (count >= GROUP_MEMBER_LIMIT) throw new ApiError(400, "group_full", "error.group_full");

    const timestamp = now().toISOString();
    const joined = member
      ? db.query<{ id: number }, { memberId: number; now: string }>(
        "UPDATE members SET removed_at = NULL, joined_at = $now WHERE id = $memberId RETURNING id",
      ).get({ memberId: member.id, now: timestamp })!
      : db.query<{ id: number }, { id: string; accountId: number; now: string }>(
        `INSERT INTO members (group_id, account_id, role, joined_at)
         VALUES ($id, $accountId, 'member', $now) RETURNING id`,
      ).get({ id, accountId, now: timestamp })!;
    logGroupEvent(db, id, joined.id, "member_joined", timestamp);
    return joined.id;
  }).immediate();
  return c.json({ memberId });
});

groupRoutes.patch("/api/groups/:id", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = c.req.param("id");
  access.requireLeader(id);
  requireJson(c);
  const patch = await readJson(c, updateGroupSchema);
  db.transaction(() => {
    const { group, leaderId } = access.requireLeader(id);
    const { title = group.title, dueDate = group.dueDate, brief = group.brief } = patch;
    const timestamp = now().toISOString();
    db.query(
      "UPDATE groups SET title = $title, due_date = $dueDate, brief = $brief, updated_at = $now WHERE id = $id",
    ).run({ id, title, dueDate, brief, now: timestamp });
    logGroupEvent(db, id, leaderId, "group_updated", timestamp);
  }).immediate();
  return c.json({ ok: true });
});

groupRoutes.delete("/api/groups/:id/members/:memberId", async (c) => {
  const access = await readGroupAccess(c);
  const { db, now } = c.var.deps;
  const id = c.req.param("id");
  db.transaction(() => {
    const { leaderId } = access.requireLeader(id);
    const memberId = intParam(c, "memberId");
    const member = db.query<{ role: string }, { id: string; memberId: number }>(
      "SELECT role FROM members WHERE group_id = $id AND id = $memberId AND removed_at IS NULL",
    ).get({ id, memberId });
    if (!member) throw groupNotFound();
    if (member.role === "leader") throw new ApiError(400, "cannot_remove_leader", "error.cannot_remove_leader");

    const timestamp = now().toISOString();
    db.query("UPDATE members SET removed_at = $now WHERE id = $memberId").run({ now: timestamp, memberId });
    returnMemberTasksToOpen(db, id, memberId, leaderId, timestamp);
    logGroupEvent(db, id, leaderId, "member_removed", timestamp, JSON.stringify({ memberId }));
  }).immediate();
  return c.json({ ok: true });
});

groupRoutes.delete("/api/groups/:id", async (c) => {
  const access = await readGroupAccess(c);
  const { db } = c.var.deps;
  const id = c.req.param("id");
  access.requireLeader(id);
  requireJson(c);
  const { confirmTitle } = await readJson(c, confirmationSchema);
  db.transaction(() => {
    const { group } = access.requireLeader(id);
    if (confirmTitle !== group.title) throw new ApiError(400, "confirm_title_mismatch", "error.confirm_title_mismatch");
    db.query("DELETE FROM groups WHERE id = $id").run({ id });
  }).immediate();
  return c.json({ ok: true });
});
