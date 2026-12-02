import type { Database } from "bun:sqlite";
import { getGroup, type Group } from "./groups/store.ts";
import { listTasks, type Task } from "./groups/tasks.ts";
import { instance } from "./instance.ts";
import type { Locale, Translate } from "./types.ts";

type ReceiptTask = Pick<Task, "id" | "title" | "effort">;
export type ReceiptMember = {
  id: number;
  displayName: string;
  role: "leader" | "member";
  doneTasks: (ReceiptTask & { doneAt: string; evidenceUrl: string | null })[];
  claimedTasks: ReceiptTask[];
  doneEffort: number;
  claimedEffort: number;
  totalEffort: number;
  sharePercent: number;
};
export type Receipt = {
  group: Pick<Group, "id" | "title" | "dueDate" | "isSample">;
  generatedAt: string;
  totalEffort: number;
  members: ReceiptMember[];
  unclaimedTasks: (ReceiptTask & { status: "open" | "proposed" })[];
};

type MemberRow = Pick<ReceiptMember, "id" | "role"> & { displayName: string | null };

export function readReceipt(db: Database, groupId: string, now: Date, t: Translate): Receipt {
  return db.transaction(() => {
    const { id, title, dueDate, isSample } = getGroup(db, groupId);
    const rows = db.query<MemberRow, { id: string }>(
      `SELECT m.id, m.role, COALESCE(a.display_name, m.sample_name) AS displayName
       FROM members m LEFT JOIN accounts a ON a.id = m.account_id
       WHERE m.group_id = $id AND (
         (m.removed_at IS NULL AND (m.account_id IS NOT NULL OR m.sample_name IS NOT NULL))
         OR EXISTS (SELECT 1 FROM tasks t WHERE t.group_id = $id AND t.holder_member_id = m.id)
       ) ORDER BY m.joined_at, m.id`,
    ).all({ id });
    const members = rows.map<ReceiptMember>((row) => ({
      ...row, displayName: row.displayName ?? t("group.former_member"), doneTasks: [], claimedTasks: [],
      doneEffort: 0, claimedEffort: 0, totalEffort: 0, sharePercent: 0,
    }));
    const byId = new Map(members.map((member) => [member.id, member]));
    const unclaimedTasks: Receipt["unclaimedTasks"] = [];
    let totalEffort = 0;
    for (const { id, title, effort, status, holderMemberId, doneAt, evidenceUrl } of listTasks(db, groupId)) {
      const task = { id, title, effort };
      totalEffort += effort;
      if (status === "open" || status === "proposed") {
        unclaimedTasks.push({ ...task, status });
        continue;
      }
      const member = holderMemberId === null ? undefined : byId.get(holderMemberId);
      if (!member) continue;
      if (status === "done" && doneAt !== null) {
        member.doneTasks.push({ ...task, doneAt, evidenceUrl });
        member.doneEffort += effort;
      } else if (status === "claimed") {
        member.claimedTasks.push(task);
        member.claimedEffort += effort;
      }
    }
    for (const member of members) {
      member.totalEffort = member.doneEffort + member.claimedEffort;
      member.sharePercent = totalEffort ? Math.round(100 * member.totalEffort / totalEffort) : 0;
    }
    return { group: { id, title, dueDate, isSample }, generatedAt: now.toISOString(), totalEffort, members, unclaimedTasks };
  })();
}

export function formatReceiptDate(date: string, locale: Locale, includeYear = true): string {
  // A consistent calendar date for the rendered, copied and printed Receipt.
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    day: "numeric", month: "short", year: includeYear ? "numeric" : undefined, timeZone: "UTC",
  }).format(new Date(date));
}

export function receiptDisclosure(t: Translate): string {
  return t("receipt.self_reported", { instance: instance.name });
}

export function formatReceiptText(receipt: Receipt, t: Translate, locale: Locale): string {
  const singleLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ");
  const lines = [
    singleLine(receipt.group.title),
    t("receipt.due_date", { date: formatReceiptDate(receipt.group.dueDate, locale) }),
    t("receipt.generated", { date: formatReceiptDate(receipt.generatedAt, locale) }),
    receiptDisclosure(t),
    t("effort.total", { points: receipt.totalEffort }),
  ];
  for (const member of receipt.members) {
    const name = singleLine(member.displayName);
    lines.push("");
    for (const task of member.doneTasks) {
      const vars = {
        member: name, task: singleLine(task.title), points: task.effort, date: formatReceiptDate(task.doneAt, locale, false),
      };
      lines.push(task.evidenceUrl
        ? t("receipt.text_done_evidence", { ...vars, url: singleLine(task.evidenceUrl) })
        : t("receipt.text_done", vars));
    }
    for (const task of member.claimedTasks) {
      lines.push(t("receipt.text_claimed", { member: name, task: singleLine(task.title), points: task.effort }));
    }
    lines.push(t("receipt.text_subtotal", { member: name, points: member.totalEffort, share: member.sharePercent }));
  }
  lines.push("", t("receipt.unclaimed"));
  for (const task of receipt.unclaimedTasks) {
    lines.push(t("receipt.text_unclaimed", { task: singleLine(task.title), points: task.effort, status: t(`task.${task.status}`) }));
  }
  if (!receipt.unclaimedTasks.length) lines.push(t("receipt.no_unclaimed"));
  return lines.join("\n");
}
