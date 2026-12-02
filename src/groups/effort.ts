import type { Translate } from "../types.ts";
import type { Task } from "./tasks.ts";

type EffortMember = { id: number; displayName: string };

export function summarizeEffort(tasks: Task[], members: EffortMember[], t: Translate) {
  const totals = members.map((member, colorIndex) => ({
    ...member, colorIndex, claimedEffort: 0, doneEffort: 0, totalEffort: 0,
  }));
  const byId = new Map(totals.map((member) => [member.id, member]));
  let openEffort = 0;
  let proposedEffort = 0;
  let totalEffort = 0;
  for (const task of tasks) {
    totalEffort += task.effort;
    const holder = task.holderMemberId === null ? undefined : byId.get(task.holderMemberId);
    if (task.status === "proposed") proposedEffort += task.effort;
    else if (task.status === "open" || !holder) openEffort += task.effort;
    else {
      if (task.status === "done") holder.doneEffort += task.effort;
      else holder.claimedEffort += task.effort;
      holder.totalEffort += task.effort;
    }
  }

  const segments: { x: number; width: number; className: string; label: string }[] = [];
  let offset = 0;
  function segment(points: number, className: string, label: string) {
    if (!points) return;
    const x = offset / totalEffort * 100;
    offset += points;
    segments.push({ x, width: offset / totalEffort * 100 - x, className, label });
  }
  const breakdown = totals.map((member) => {
    const { displayName, colorIndex, claimedEffort, doneEffort, totalEffort } = member;
    for (const [status, points] of [["done", doneEffort], ["claimed", claimedEffort]] as const) {
      segment(points, `effort-color-${colorIndex} effort-${status}`,
        t("effort.member_segment", { member: displayName, status: t(`task.${status}`), points }));
    }
    return { ...member, label: t("effort.member", { done: doneEffort, claimed: claimedEffort, total: totalEffort }) };
  });
  segment(openEffort, "effort-open", t("effort.pool_segment", { status: t("task.open"), points: openEffort }));
  segment(proposedEffort, "effort-proposed", t("effort.pool_segment", { status: t("task.proposed"), points: proposedEffort }));
  return {
    members: breakdown, openEffort, proposedEffort, totalEffort, segments,
    totalLabel: t("effort.total", { points: totalEffort }),
    unclaimedLabel: t("effort.pool", { open: openEffort, proposed: proposedEffort, total: openEffort + proposedEffort }),
  };
}
