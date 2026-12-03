import type { GroupState } from "../groups/store.ts";
import { TASK_EFFORT_VALUES, TASK_STATUSES } from "../groups/tasks.ts";
import type { Translate } from "../types.ts";
import { EvidenceLink } from "./evidence.tsx";

type Task = GroupState["tasks"][number];
type TasksProps = Pick<GroupState, "tasks" | "viewer" | "members" | "splitSummary"> & {
  t: Translate; draft: GroupState["ai"] | null; isSample: boolean;
};

export function EffortBar({ effort, t }: { effort: GroupState["effort"]; t: Translate }) {
  return (
    <section class="card effort-card" data-group-effort>
      <h2 id="effort-heading">{t("effort.heading")}</h2>
      <p class="muted" data-effort-total>{effort.totalLabel}</p>
      <svg viewBox="0 0 100 20" preserveAspectRatio="none" class="effort-bar" role="img"
        aria-labelledby="effort-heading" aria-describedby="effort-legend" data-effort-bar hidden={effort.totalEffort === 0}>
        <defs>
          <pattern id="effort-proposed-hatch" width={2} height={6} patternUnits="userSpaceOnUse">
            <path class="effort-hatch-line" d="M -1 3 L 1 -3 M 0 6 L 2 0 M 1 9 L 3 3" />
          </pattern>
        </defs>
        <g data-effort-segments>
          {effort.segments.map((segment) => (
            <>
              <rect class={segment.className} x={segment.x} y={0} width={segment.width} height={20}>
                <title>{segment.label}</title>
              </rect>
              {segment.hatched && <rect class="effort-hatch-overlay" x={segment.x} y={0} width={segment.width} height={20} aria-hidden="true" />}
            </>
          ))}
        </g>
      </svg>
      <ul id="effort-legend" class="group-list effort-legend" data-effort-legend data-unclaimed={t("effort.unclaimed")}>
        {effort.members.map((member) => (
          <li key={member.id}>
            <span class={`effort-swatch effort-color-${member.colorIndex}`} aria-hidden="true" />
            <div><strong>{member.displayName}</strong><span>{member.label}</span></div>
          </li>
        ))}
        <li>
          <span class="effort-swatch effort-open" aria-hidden="true" />
          <div><strong>{t("effort.unclaimed")}</strong><span>{effort.unclaimedLabel}</span></div>
        </li>
      </ul>
    </section>
  );
}

function TaskButton({ action, label, position }: { action: string; label: string; position?: number }) {
  return (
    <button type="button" class="button button-secondary" data-task-action={action} data-position={position} disabled>{label}</button>
  );
}

const EVIDENCE_FILE_ACCEPT = ".pdf,.docx,.pptx,.xlsx,.zip,.txt,.md,.csv,image/png,image/jpeg,image/webp";

function EvidenceForm({ mode, url, t }: { mode: "finish" | "evidence"; url: string | null; t: Translate }) {
  return (
    <form class="task-evidence-form" method="post" data-task-form={mode}>
      <label class="field"><span>{t("task.evidence_optional")}</span>
        <input type="text" inputmode="url" name="evidenceUrl" value={url ?? ""} maxlength={500} />
      </label>
      <label class="field"><span>{t("task.evidence_file")}</span>
        <input type="file" name="evidenceFile" accept={EVIDENCE_FILE_ACCEPT} />
      </label>
      <button class="button button-primary" type="submit" disabled>{t(mode === "finish" ? "task.done" : "task.save_evidence")}</button>
      <p class="form-feedback" role="status" data-task-evidence-feedback />
    </form>
  );
}

export function TaskSummary({ task }: { task: Pick<Task, "title" | "description" | "effortLabel" | "status" | "statusLabel" | "holderLabel"> }) {
  return (
    <>
      <strong class="task-title"><span data-task-title>{task.title}</span></strong>
      {task.description && <p class="task-description" data-task-description>{task.description}</p>}
      <div class="task-meta">
        <small class="task-badge">{task.effortLabel}</small>
        <small class={`task-badge task-status-${task.status}`}>{task.statusLabel}</small>
        <small>{task.holderLabel}</small>
      </div>
    </>
  );
}

function TaskRow({ task, index, length, isLeader, color, t }: {
  task: Task; index: number; length: number; isLeader: boolean; color: number | undefined; t: Translate;
}) {
  return (
    <li class={color === undefined ? "task-row" : `task-row effort-color-${color}`} data-task-id={task.id}
      data-effort={task.effort} data-status={task.status} data-holder={task.holderMemberId ?? ""}>
      <TaskSummary task={task} />
      {task.status === "done" && task.evidenceUrl && <EvidenceLink url={task.evidenceUrl} t={t} />}
      {(task.actions.some((action) => action !== "finish") || isLeader) && (
        <div class="actions">
          {task.actions.filter((action) => action !== "finish").map((action) => (
            <TaskButton key={action} action={action} label={t(`task.${action}`)} />
          ))}
          {isLeader && <>
            <TaskButton action="edit" label={t("task.edit")} />
            <TaskButton action="assign" label={t("task.assign")} />
            {index > 0 && <TaskButton action="move" label={t("task.move_up")} position={index - 1} />}
            {index < length - 1 && <TaskButton action="move" label={t("task.move_down")} position={index + 1} />}
            <TaskButton action="delete" label={t("task.delete")} />
          </>}
        </div>
      )}
      {task.actions.includes("finish") && <EvidenceForm mode="finish" url={task.evidenceUrl} t={t} />}
      {task.status === "done" && (isLeader || task.actions.includes("reopen")) && (
        <details class="task-evidence-editor" data-task-evidence-editor>
          <summary>{t("task.edit_evidence")}</summary>
          <EvidenceForm mode="evidence" url={task.evidenceUrl} t={t} />
        </details>
      )}
    </li>
  );
}

function TaskEditor({ mode, t, members, initiallyOpen = false }: {
  mode: "create" | "edit" | "assign"; t: Translate; members: TasksProps["members"]; initiallyOpen?: boolean;
}) {
  return (
    <form class="task-editor" method="post" data-task-editor={mode} hidden={!initiallyOpen}>
      <h3>{t(`task.${mode === "create" ? "add" : mode}`)}</h3>
      {mode !== "create" && <p data-task-editor-title />}
      {mode === "assign" ? <>
        <label class="field"><span>{t("task.status")}</span>
          <select name="status">
            {TASK_STATUSES.map((status) => <option value={status}>{t(`task.${status}`)}</option>)}
          </select>
        </label>
        <label class="field"><span>{t("task.holder_field")}</span>
          <select name="holderMemberId" data-no-holder={t("task.no_holder")}>
            <option value="">{t("task.no_holder")}</option>
            {members.map((member) => <option value={member.id}>{member.displayName}</option>)}
          </select>
        </label>
      </> : <>
        <label class="field"><span>{t("task.title")}</span><input type="text" name="title" maxlength={80} required /></label>
        <label class="field"><span>{t("task.description")}</span><textarea name="description" rows={3} maxlength={300} /></label>
        <label class="field"><span>{t("task.effort")}</span>
          <select name="effort">
            {TASK_EFFORT_VALUES.map((effort) => <option value={effort}>{effort}</option>)}
          </select>
        </label>
      </>}
      <div class="actions">
        <button type="submit" class="button button-primary" disabled>{t(mode === "create" ? "task.add" : "group.save")}</button>
        <button type="button" class="button button-secondary" data-task-cancel>{t("task.cancel")}</button>
      </div>
      <p class="form-feedback" role="status" data-task-editor-feedback />
    </form>
  );
}

/** A holder's Effort colour follows join order, the same as the Effort bar. */
function memberColor(members: TasksProps["members"], holderId: number | null): number | undefined {
  if (holderId === null) return undefined;
  const index = members.findIndex((member) => member.id === holderId);
  return index === -1 ? undefined : index;
}

export function GroupTasks({ tasks, viewer, members, splitSummary, t, draft, isSample }: TasksProps) {
  return (
    <section class="card tasks-card" id={isSample ? "sample-tasks" : undefined} data-task-section data-claim={t("task.claim")} data-release={t("task.release")}
      data-accept={t("task.accept")} data-decline={t("task.decline")} data-finish={t("task.done")} data-reopen={t("task.reopen")}
      data-edit={t("task.edit")} data-assign={t("task.assign")} data-delete={t("task.delete")}
      data-move-up={t("task.move_up")} data-move-down={t("task.move_down")} data-confirm-delete={t("task.confirm_delete")}
      data-evidence-optional={t("task.evidence_optional")} data-evidence-file={t("task.evidence_file")}
      data-evidence-uploading={t("task.evidence_uploading")} data-evidence-link={t("task.evidence")}
      data-evidence-self-reported={t("task.self_reported")} data-edit-evidence={t("task.edit_evidence")}
      data-save-evidence={t("task.save_evidence")} data-evidence-saved={t("task.evidence_saved")}
      data-undo={t("task.undo")} data-released={t("task.released")} data-reopened={t("task.reopened")}
      data-discard={t("task.discard_edits")}>
      <h2>{t("group.tasks")}</h2>
      <div role="status">
        <p class="split-summary" data-split-summary hidden={!splitSummary}>{splitSummary}</p>
      </div>
      {viewer.isLeader && <>
        <div class="actions">
          {draft && (
            // Keep the button available so the server can explain why drafting is blocked.
            <button type="button" class="button button-primary" data-task-draft disabled
              data-draft={t("ai.draft")} data-redraft={t("ai.redraft")} data-drafting={t("ai.drafting")}
              data-is-redraft={String(draft.isRedraft)} data-error={t("ai.error.upstream")}>
              {t(draft.isRedraft ? "ai.redraft" : "ai.draft")}
            </button>
          )}
          <TaskButton action="create" label={t("task.add")} />
          <button type="button" class="button button-primary" data-group-split disabled>{t("split.suggest")}</button>
        </div>
        {draft && <p class="alert alert-error draft-feedback" role="alert" data-draft-feedback />}
        <TaskEditor mode="create" t={t} members={members} initiallyOpen={!draft && !isSample} />
        <TaskEditor mode="edit" t={t} members={members} />
        <TaskEditor mode="assign" t={t} members={members} />
      </>}
      <div class="task-notices" data-task-notices />
      <p class="form-feedback" role="status" data-task-feedback />
      <label class="task-filter" for="task-member-filter" hidden={tasks.length === 0}>
        <span>{t("task.filter_by_member")}</span>
        <select
          id="task-member-filter"
          data-task-filter
          data-filter-all={t("task.filter_all")}
          data-filter-unclaimed={t("task.filter_unclaimed")}
        >
          <option value="all">{t("task.filter_all")}</option>
          <option value="unclaimed">{t("task.filter_unclaimed")}</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>{member.displayName}</option>
          ))}
        </select>
      </label>
      <p class="muted" data-tasks-empty hidden={tasks.length !== 0}>{t("group.no_tasks")}</p>
      <p class="muted" data-tasks-filter-empty hidden>{t("task.filter_empty")}</p>
      <ul class="group-list task-list" data-group-tasks>
        {tasks.map((task, index) => <TaskRow key={task.id} task={task} index={index} length={tasks.length} isLeader={viewer.isLeader}
          color={memberColor(members, task.holderMemberId)} t={t} />)}
      </ul>
    </section>
  );
}
