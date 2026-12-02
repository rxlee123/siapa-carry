import { formatReceiptDate, formatReceiptText, receiptDisclosure, type Receipt, type ReceiptMember } from "../receipt.ts";
import type { Locale, Translate } from "../types.ts";
import { EvidenceLink } from "./evidence.tsx";
import { Layout, type LayoutProps } from "./layout.tsx";

function MemberSection({ member, t, locale }: { member: ReceiptMember; t: Translate; locale: Locale }) {
  return (
    <section class="card receipt-member" aria-labelledby={`receipt-member-${member.id}`}>
      <h2 id={`receipt-member-${member.id}`}>
        {member.displayName}{member.role === "leader" && <small class="member-role">{t("group.leader")}</small>}
      </h2>
      {member.doneTasks.length || member.claimedTasks.length ? (
        <ul class="group-list receipt-tasks">
          {member.doneTasks.map((task) => (
            <li key={task.id}>
              <strong>{task.title}</strong>
              <div class="task-meta">
                <span>{t("task.effort_points", { points: task.effort })}</span>
                <time datetime={task.doneAt}>{t("receipt.done_on", { date: formatReceiptDate(task.doneAt, locale, false) })}</time>
                {task.evidenceUrl && <EvidenceLink url={task.evidenceUrl} t={t} />}
              </div>
            </li>
          ))}
          {member.claimedTasks.map((task) => (
            <li key={task.id}>
              <strong>{task.title}</strong>
              <div class="task-meta">
                <span>{t("task.effort_points", { points: task.effort })}</span>
                <span>{t("task.claimed")}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : <p class="muted">{t("receipt.no_member_tasks")}</p>}
      <p class="receipt-subtotal">{t("receipt.member_share", { points: member.totalEffort, share: member.sharePercent })}</p>
    </section>
  );
}

// The read-only summary can also be embedded in the Lecturer view.
export function ReceiptContent({ receipt, t, locale }: { receipt: Receipt; t: Translate; locale: Locale }) {
  const { group, generatedAt, totalEffort, members, unclaimedTasks } = receipt;
  return (
    <>
      <header class="receipt-heading">
        <p class="muted">{t(group.isSample ? "receipt.sample" : "receipt.title")}</p>
        <h1>{group.title}</h1>
        <p><time datetime={group.dueDate}>{t("receipt.due_date", { date: formatReceiptDate(group.dueDate, locale) })}</time></p>
        <p><time datetime={generatedAt}>{t("receipt.generated", { date: formatReceiptDate(generatedAt, locale) })}</time></p>
        <p class="muted">{receiptDisclosure(t)}</p>
        <p><strong>{t("effort.total", { points: totalEffort })}</strong></p>
      </header>
      {members.map((member) => <MemberSection key={member.id} member={member} t={t} locale={locale} />)}
      <section class="card receipt-unclaimed" aria-labelledby="receipt-unclaimed">
        <h2 id="receipt-unclaimed">{t("receipt.unclaimed")}</h2>
        {unclaimedTasks.length ? (
          <ul class="group-list receipt-tasks">
            {unclaimedTasks.map((task) => (
              <li key={task.id}>
                <strong>{task.title}</strong>
                <div class="task-meta">
                  <span>{t("task.effort_points", { points: task.effort })}</span>
                  <span>{t(`task.${task.status}`)}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : <p class="muted">{t("receipt.no_unclaimed")}</p>}
      </section>
    </>
  );
}

export function ReceiptPage({ receipt, t, locale, account }: Omit<LayoutProps, "children" | "title"> & { receipt: Receipt }) {
  return (
    <Layout locale={locale} t={t} account={account} title={t("receipt.page_title", { group: receipt.group.title })}>
      <article class="receipt-page">
        <div class="no-print" data-receipt-actions>
          <div class="actions">
            <button type="button" class="button button-primary" disabled data-copy-receipt
              data-copied={t("receipt.copied")} data-copy-manually={t("receipt.copy_manually")}>{t("receipt.copy")}</button>
            <button type="button" class="button button-secondary" disabled data-print-receipt>{t("receipt.print")}</button>
            <a class="button button-secondary" href={`/g/${receipt.group.id}`}>{t("receipt.back")}</a>
          </div>
          <p class="form-feedback" role="status" data-receipt-feedback />
          <div class="field receipt-copy-field" hidden data-receipt-copy-field>
            <label for="receipt-copy-text">{t("receipt.copy_source")}</label>
            <textarea id="receipt-copy-text" rows={8} readonly data-receipt-text>{formatReceiptText(receipt, t, locale)}</textarea>
          </div>
        </div>
        <ReceiptContent receipt={receipt} t={t} locale={locale} />
      </article>
    </Layout>
  );
}
