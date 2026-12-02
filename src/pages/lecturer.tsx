import type { GroupState } from "../groups/store.ts";
import { formatReceiptDate, type Receipt } from "../receipt.ts";
import { Layout, type LayoutProps } from "./layout.tsx";
import { ReceiptContent } from "./receipt.tsx";
import { EffortBar, TaskSummary } from "./tasks.tsx";

export type LecturerView = {
  group: Pick<GroupState["group"], "title" | "dueDate" | "brief" | "isSample">;
  effort: GroupState["effort"];
  tasks: Pick<GroupState["tasks"][number], "id" | "title" | "description" | "effortLabel" | "status" | "statusLabel" | "holderLabel">[];
  events: Pick<GroupState["events"][number], "id" | "message" | "createdAt">[];
  receipt: Omit<Receipt, "group"> & { group: Omit<Receipt["group"], "id"> };
};

export function LecturerPage({ view, t, locale }: Pick<LayoutProps, "locale" | "t"> & { view: LecturerView }) {
  const { group, effort, tasks, events, receipt } = view;
  return (
    <Layout locale={locale} t={t} account={null} hideAccountNav title={t("lecturer.view")}>
      <article class="group-page">
        <header>
          <p class="muted">{t("lecturer.view")}</p>
          {group.isSample && <p class="muted">{t("group.sample")}</p>}
          <h1>{group.title}</h1>
          <p><time datetime={group.dueDate}>{t("receipt.due_date", { date: formatReceiptDate(group.dueDate, locale) })}</time></p>
        </header>
        <section class="card">
          <h2>{t("group.brief")}</h2>
          {group.brief ? <div class="brief-text">{group.brief}</div> : <p class="muted">{t("brief.empty")}</p>}
        </section>
        <EffortBar effort={effort} t={t} />
        <section class="card">
          <h2>{t("group.tasks")}</h2>
          {tasks.length ? (
            <ul class="group-list task-list">
              {tasks.map((task) => <li class="task-row" key={task.id}><TaskSummary task={task} /></li>)}
            </ul>
          ) : <p class="muted">{t("group.no_tasks")}</p>}
        </section>
        <section class="receipt-page" aria-labelledby="lecturer-receipt-heading">
          <ReceiptContent receipt={receipt} t={t} locale={locale} embedded />
        </section>
        <section class="card">
          <h2>{t("group.change_log")}</h2>
          {events.length ? (
            <ol class="group-list">
              {events.map((event) => (
                <li key={event.id}>
                  {event.message}{" · "}<time class="muted" datetime={event.createdAt} data-local-time>{event.createdAt}</time>
                </li>
              ))}
            </ol>
          ) : <p class="muted">{t("group.no_events")}</p>}
        </section>
      </article>
    </Layout>
  );
}
