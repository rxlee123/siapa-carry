import type { Database } from "bun:sqlite";
import { ApiError } from "../http/errors.ts";
import { GROUP_ID_PATTERN } from "../ids.ts";
import type { Translate } from "../types.ts";
import { summarizeEffort } from "./effort.ts";
import { availableTaskActions, listTasks, type Task } from "./tasks.ts";

export type GroupFields = { title: string; dueDate: string; brief: string };
type GroupRow = GroupFields & { id: string; isSample: 0 | 1 };
export type Group = GroupFields & { id: string; isSample: boolean };
type MemberRow = {
  id: number;
  displayName: string | null;
  role: "leader" | "member";
  joinedAt: string;
  lecturerPromptDismissedAt: string | null;
};
export type LecturerLink = {
  on: boolean;
  lastOpenedAt: string | null;
  showNamePrompt?: boolean;
  url?: string | null;
};
type EventRow = {
  id: number;
  memberId: number | null;
  taskId: number | null;
  displayName: string | null;
  kind: string;
  detail: string;
  createdAt: string;
};
type GroupEventKind = "group_created" | "member_joined" | "group_updated" | "member_removed" | "split" | "tasks_drafted"
  | "lecturer_link_on" | "lecturer_link_off";
export const MAX_REDRAFTS = 3;

export function groupNotFound(): ApiError {
  return new ApiError(404, "not_found", "error.not_found");
}

export type AccountGroupSummary = {
  id: string;
  title: string;
  dueDate: string;
  role: "leader" | "member";
  memberCount: number;
  doneTasks: number;
  totalTasks: number;
};

export function listAccountGroups(db: Database, accountId: number, limit = -1): AccountGroupSummary[] {
  return db.query<AccountGroupSummary, { accountId: number; limit: number }>(
    `SELECT g.id,
            g.title,
            g.due_date AS dueDate,
            m.role,
            (SELECT COUNT(*) FROM members am WHERE am.group_id = g.id AND am.removed_at IS NULL) AS memberCount,
            (SELECT COUNT(*) FROM tasks t WHERE t.group_id = g.id AND t.status = 'done') AS doneTasks,
            (SELECT COUNT(*) FROM tasks t WHERE t.group_id = g.id) AS totalTasks
     FROM members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.account_id = $accountId AND m.removed_at IS NULL AND g.is_sample = 0
     ORDER BY m.joined_at DESC, m.id DESC
     LIMIT $limit`,
  ).all({ accountId, limit });
}

export function getGroup(db: Database, id: string): Group {
  if (!GROUP_ID_PATTERN.test(id)) throw groupNotFound();
  const row = db.query<GroupRow, { id: string }>(
    "SELECT id, title, brief, due_date AS dueDate, is_sample AS isSample FROM groups WHERE id = $id",
  ).get({ id });
  if (!row) throw groupNotFound();
  return { ...row, isSample: row.isSample === 1 };
}

export function isSampleGroup(db: Database, id: string): boolean {
  return Boolean(db.query("SELECT 1 FROM groups WHERE id = $id AND is_sample = 1").get({ id }));
}

export function requireGroupLeader(db: Database, groupId: string, accountId: number) {
  const group = getGroup(db, groupId);
  const leader = db.query<{ id: number }, { groupId: string; accountId: number }>(
    "SELECT id FROM members WHERE group_id = $groupId AND account_id = $accountId AND role = 'leader' AND removed_at IS NULL",
  ).get({ groupId, accountId });
  if (!leader) throw new ApiError(403, "leader_only", "error.leader_only");
  return { group, leaderId: leader.id };
}

export function logGroupEvent(db: Database, groupId: string, memberId: number, kind: GroupEventKind, now: string, detail = "{}") {
  db.query(
    "INSERT INTO events (group_id, member_id, kind, detail, created_at) VALUES ($groupId, $memberId, $kind, $detail, $now)",
  ).run({ groupId, memberId, kind, detail, now });
}

export function lecturerLinkUrl(publicUrl: string, token: string): string {
  return `${publicUrl}/l/${token}`;
}

const eventKeys = new Map<string, string>([
  ["group_created", "event.group_created"],
  ["member_joined", "event.member_joined"],
  ["group_updated", "event.group_updated"],
  ["member_removed", "event.member_removed"],
  ["split", "event.split"],
  ["lecturer_link_on", "event.lecturer_link_on"],
  ["lecturer_link_off", "event.lecturer_link_off"],
]);

export function readDraftHistory(db: Database, groupId: string) {
  // Only completed drafts count as redrafts. Failed attempts still count against the daily cap.
  return db.query<{ redraftsUsed: number; isRedraft: 0 | 1 }, { groupId: string }>(
    `SELECT redrafts_used AS redraftsUsed,
            EXISTS(SELECT 1 FROM events WHERE group_id = $groupId AND kind = 'tasks_drafted') AS isRedraft
     FROM groups WHERE id = $groupId`,
  ).get({ groupId })!;
}

export type GroupState = ReturnType<typeof readGroupState>;

export function readGroupState(
  db: Database,
  group: Group,
  identity: { memberId: number | null; signedIn: boolean },
  t: Translate,
  aiAvailable: boolean,
  publicUrl: string,
) {
  const { id } = group;
  return db.transaction(() => {
    const rows = db.query<MemberRow, { id: string }>(
      `SELECT m.id, COALESCE(a.display_name, m.sample_name) AS displayName,
              m.role, m.joined_at AS joinedAt, m.lecturer_prompt_dismissed_at AS lecturerPromptDismissedAt
       FROM members m LEFT JOIN accounts a ON a.id = m.account_id
       WHERE m.group_id = $id AND m.removed_at IS NULL
       ORDER BY m.joined_at, m.id`,
    ).all({ id });
    const member = rows.find((row) => row.id === identity.memberId);
    const members = rows.map((row) => ({
      id: row.id, displayName: row.displayName ?? t("group.former_member"), role: row.role, joinedAt: row.joinedAt,
    }));
    const byId = new Map(members.map((member) => [member.id, member.displayName]));
    const holderLabel = (id: number | null) => id === null ? t("task.no_holder") :
      t("task.holder", { member: byId.get(id) ?? t("group.former_member") });
    const tasks = listTasks(db, id).map((task) => {
      const actions = availableTaskActions(task, member?.id ?? null);
      return {
        ...task,
        actions,
        effortLabel: t("task.effort_points", { points: task.effort }),
        statusLabel: t(actions.includes("accept") ? "task.proposed_to_you" : `task.${task.status}`),
        holderLabel: holderLabel(task.holderMemberId),
      };
    });
    const effort = summarizeEffort(tasks, members, t);
    const splitSummary = effort.proposedEffort > 0 ? t("split.projected_totals", {
      totals: effort.members.map((member) => t("split.member_total", {
        member: member.displayName, points: member.totalEffort + member.proposedEffort,
      })).join(" · "),
    }) : null;
    const events = db.query<EventRow, { id: string }>(
      `SELECT e.id, e.kind, e.member_id AS memberId, e.task_id AS taskId, e.created_at AS createdAt, e.detail,
              COALESCE(a.display_name, m.sample_name) AS displayName
       FROM events e LEFT JOIN members m ON m.id = e.member_id LEFT JOIN accounts a ON a.id = m.account_id
       WHERE e.group_id = $id ORDER BY e.id DESC LIMIT 20`,
    ).all({ id }).map(({ displayName, detail: json, ...event }) => {
      type TaskSnapshot = Omit<Task, "evidenceUrl"> & { hasEvidence?: boolean };
      const detail = JSON.parse(json) as { before?: TaskSnapshot | null; after?: TaskSnapshot | null; count?: number; redraft?: boolean };
      const task = detail.after ?? detail.before;
      const vars = { member: displayName ?? t("group.former_member") };
      const message = event.kind === "tasks_drafted"
        ? t(detail.redraft ? "event.tasks_redrafted" : "event.tasks_drafted", { ...vars, count: detail.count ?? 0 })
        : event.kind.startsWith("task_") && task
          ? t(`event.${event.kind}`, { ...vars, task: task.title, status: t(`task.${task.status}`), holder: holderLabel(task.holderMemberId) })
          : t(eventKeys.get(event.kind) ?? "event.changed", vars);
      return { ...event, detail, message };
    });
    const viewer = {
      signedIn: identity.signedIn,
      isMember: member !== undefined,
      isLeader: member?.role === "leader",
      memberId: member?.id ?? null,
    };
    const { redraftsUsed, isRedraft } = readDraftHistory(db, id);
    const ai = {
      available: aiAvailable,
      redraftsUsed,
      maxRedrafts: MAX_REDRAFTS,
      canDraft: aiAvailable && viewer.isLeader && !group.isSample && Boolean(group.brief.trim()) && redraftsUsed < MAX_REDRAFTS,
      isRedraft: Boolean(isRedraft),
    };
    const link = db.query<{ on: 0 | 1; token: string | null; onAt: string | null; lastOpenedAt: string | null },
      { id: string; isLeader: 0 | 1 }>(
      `SELECT lecturer_token IS NOT NULL AS "on", CASE WHEN $isLeader THEN lecturer_token END AS token,
              lecturer_link_on_at AS onAt, lecturer_last_opened_at AS lastOpenedAt
       FROM groups WHERE id = $id`,
    ).get({ id, isLeader: viewer.isLeader ? 1 : 0 })!;
    const lecturerLink: LecturerLink = { on: Boolean(link.on), lastOpenedAt: link.lastOpenedAt };
    if (member) lecturerLink.showNamePrompt = lecturerLink.on && (member.lecturerPromptDismissedAt === null ||
      (link.onAt !== null && member.lecturerPromptDismissedAt < link.onAt));
    if (viewer.isLeader) lecturerLink.url = link.token ? lecturerLinkUrl(publicUrl, link.token) : null;
    return { group, members, tasks, effort, splitSummary, events, viewer, ai, lecturerLink };
  })();
}
