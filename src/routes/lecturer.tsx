import { Hono } from "hono";
import { z } from "zod";
import { requireAccount } from "../auth/session.ts";
import { parseEvidenceUrl } from "../groups/evidence.ts";
import { getGroup, groupNotFound, lecturerLinkUrl, logGroupEvent, readGroupState, requireGroupLeader } from "../groups/store.ts";
import { ApiError } from "../http/errors.ts";
import { readJson, requireJson } from "../http/validate.ts";
import { GROUP_ID_PATTERN, randomToken } from "../ids.ts";
import { LecturerPage, type LecturerView } from "../pages/lecturer.tsx";
import { readReceipt } from "../receipt.ts";
import type { AppEnv } from "../types.ts";

export const lecturerViewRoute = new Hono<AppEnv>();

lecturerViewRoute.all("/l/:token", (c) => {
  const token = c.req.param("token");
  const method = c.req.method;
  if ((method !== "GET" && method !== "HEAD") || !GROUP_ID_PATTERN.test(token)) throw groupNotFound();

  const { deps: { db, now, config }, locale, t } = c.var;
  const view = db.transaction((): LecturerView | null => {
    const openedAt = now();
    const row = method === "GET"
      ? db.query<{ id: string }, { token: string; openedAt: string }>(
        "UPDATE groups SET lecturer_last_opened_at = $openedAt WHERE lecturer_token = $token RETURNING id",
      ).get({ token, openedAt: openedAt.toISOString() })
      : db.query<{ id: string }, { token: string }>("SELECT id FROM groups WHERE lecturer_token = $token").get({ token });
    if (!row) throw groupNotFound();
    if (method === "HEAD") return null;

    const { id } = row;
    const { group, tasks, effort, events } = readGroupState(db, getGroup(db, id), { memberId: null, signedIn: false }, t, false, config.publicUrl);
    const receipt = readReceipt(db, id, openedAt, t);
    // Members can paste the private Group link into otherwise public text or Evidence.
    const redact = (text: string) => text.replaceAll(`/g/${id}`, t("lecturer.private_link")).replaceAll(id, t("lecturer.private_link"));
    const safeEvidence = (value: string | null) => {
      if (!value) return null;
      const href = parseEvidenceUrl(value)?.href;
      if (!href) return null;
      const decoded = href.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      return value.includes(id) || decoded.includes(id) || /\/g\/[A-Za-z0-9_-]{22}/.test(decoded) ? null : href;
    };
    const title = redact(group.title);
    return {
      group: { title, dueDate: group.dueDate, brief: redact(group.brief), isSample: group.isSample },
      tasks: tasks.map(({ id, title, description, effortLabel, status, statusLabel, holderLabel }) => ({
        id, title: redact(title), description: redact(description), effortLabel, status, statusLabel, holderLabel: redact(holderLabel),
      })),
      effort: {
        ...effort,
        members: effort.members.map((member) => ({ ...member, displayName: redact(member.displayName) })),
        segments: effort.segments.map((segment) => ({ ...segment, label: redact(segment.label) })),
      },
      events: events.map(({ id, message, createdAt }) => ({ id, message: redact(message), createdAt })),
      receipt: {
        ...receipt,
        group: { title, dueDate: group.dueDate, isSample: group.isSample },
        members: receipt.members.map((member) => ({
          ...member,
          displayName: redact(member.displayName),
          doneTasks: member.doneTasks.map((task) => ({ ...task, title: redact(task.title), evidenceUrl: safeEvidence(task.evidenceUrl) })),
          claimedTasks: member.claimedTasks.map((task) => ({ ...task, title: redact(task.title) })),
        })),
        unclaimedTasks: receipt.unclaimedTasks.map((task) => ({ ...task, title: redact(task.title) })),
      },
    };
  })();
  if (!view) return c.body(null, 200, { "Content-Type": "text/html; charset=UTF-8" });
  return c.html(<LecturerPage locale={locale} t={t} view={view} />);
});

const toggleSchema = z.object({ on: z.boolean() });
export const lecturerApiRoutes = new Hono<AppEnv>();

lecturerApiRoutes.post("/api/groups/:id/lecturer-link", async (c) => {
  const { id: accountId } = requireAccount(c);
  const { db, now, config } = c.var.deps;
  const id = c.req.param("id");
  requireGroupLeader(db, id, accountId);
  requireJson(c);
  const { on } = await readJson(c, toggleSchema, { on: "lecturer.link" });
  const { token, lastOpenedAt } = db.transaction(() => {
    const { leaderId } = requireGroupLeader(db, id, accountId);
    const current = db.query<{ token: string | null; lastOpenedAt: string | null }, { id: string }>(
      "SELECT lecturer_token AS token, lecturer_last_opened_at AS lastOpenedAt FROM groups WHERE id = $id",
    ).get({ id })!;
    if (on && current.token) return current;
    const timestamp = now().toISOString();
    let nextToken: string | null = null;
    if (on) {
      const inUse = db.query("SELECT 1 FROM groups WHERE id = ?1 OR lecturer_token = ?1");
      do { nextToken = randomToken(16); } while (inUse.get(nextToken));
    }
    db.query(
      `UPDATE groups SET lecturer_token = $token, lecturer_link_on_at = $onAt, lecturer_last_opened_at = NULL
       WHERE id = $id`,
    ).run({ id, token: nextToken, onAt: on ? timestamp : null });
    if (on) {
      // A new activation prompts every Member again, even when both activations share a timestamp.
      db.query("UPDATE members SET lecturer_prompt_dismissed_at = NULL WHERE group_id = $id").run({ id });
    }
    if (on || current.token) logGroupEvent(db, id, leaderId, on ? "lecturer_link_on" : "lecturer_link_off", timestamp);
    return { token: nextToken, lastOpenedAt: null };
  }).immediate();
  return c.json(token ? { on: true, url: lecturerLinkUrl(config.publicUrl, token), lastOpenedAt } : { on: false, url: null });
});

lecturerApiRoutes.post("/api/groups/:id/lecturer-prompt/dismiss", (c) => {
  const { id: accountId } = requireAccount(c);
  requireJson(c);
  const { db, now } = c.var.deps;
  const id = c.req.param("id");
  db.transaction(() => {
    getGroup(db, id);
    const { changes } = db.query(
      `UPDATE members SET lecturer_prompt_dismissed_at = $now
       WHERE group_id = $id AND account_id = $accountId AND removed_at IS NULL`,
    ).run({ id, accountId, now: now().toISOString() });
    if (!changes) throw new ApiError(403, "not_a_member", "error.lecturer_member_only");
  }).immediate();
  return c.json({ ok: true });
});
