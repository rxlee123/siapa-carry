export type SplitMember = { id: number; joinedAt: string; committedEffort: number; committedCount: number };
export type SplitTask = { id: number; effort: number; position: number };
export type SplitProposal = { taskId: number; memberId: number };
export type SplitMemberTotal = { memberId: number; committedEffort: number; proposedEffort: number; projectedTotal: number };
export type SplitResult = { proposals: SplitProposal[]; totals: SplitMemberTotal[] };

type RunningMember = SplitMember & { projectedTotal: number; proposedEffort: number; runningCount: number };

function compareMembers(a: RunningMember, b: RunningMember): number {
  return a.projectedTotal - b.projectedTotal || a.runningCount - b.runningCount ||
    (a.joinedAt < b.joinedAt ? -1 : a.joinedAt > b.joinedAt ? 1 : a.id - b.id);
}

export function split(members: readonly SplitMember[], tasks: readonly SplitTask[]): SplitResult {
  const running = members.map((member) => ({
    ...member, projectedTotal: member.committedEffort, proposedEffort: 0, runningCount: member.committedCount,
  }));
  const proposals: SplitProposal[] = [];
  const sortedTasks = [...tasks].sort((a, b) => b.effort - a.effort || a.position - b.position || a.id - b.id);
  for (const task of sortedTasks) {
    let next = running[0];
    if (!next) break;
    for (const member of running) {
      if (compareMembers(member, next) < 0) next = member;
    }
    proposals.push({ taskId: task.id, memberId: next.id });
    next.proposedEffort += task.effort;
    next.projectedTotal += task.effort;
    next.runningCount++;
  }
  return {
    proposals,
    totals: running.map(({ id, committedEffort, proposedEffort, projectedTotal }) =>
      ({ memberId: id, committedEffort, proposedEffort, projectedTotal })),
  };
}
