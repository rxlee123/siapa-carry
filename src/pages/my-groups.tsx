import type { Account } from "../auth/accounts.ts";
import type { AccountGroupSummary } from "../groups/store.ts";
import type { Locale, Translate } from "../types.ts";
import { formatReceiptDate } from "../receipt.ts";
import { Layout } from "./layout.tsx";

type MyGroupsProps = { groups: AccountGroupSummary[]; t: Translate; locale?: Locale };

export function MyGroupsPage({ account, locale, groups, t }: MyGroupsProps & { account: Account; locale: Locale }) {
  const title = t("my_groups.heading");
  return (
    <Layout locale={locale} t={t} account={account} title={title}>
      <div class="my-groups-page">
        <div class="my-groups-head">
          <h1>{title}</h1>
          <a class="button button-primary" href="/new">{t("landing.start")}</a>
        </div>
        <MyGroupsList groups={groups} t={t} locale={locale} />
      </div>
    </Layout>
  );
}

export function MyGroupsPreview({ groups, t, locale }: MyGroupsProps) {
  return (
    <section class="card my-groups" id="my-groups" data-my-groups>
      <div class="my-groups-head">
        <h2>{t("my_groups.heading")}</h2>
        <a class="button button-secondary my-groups-new" href="/new">
          {t("landing.start")}
        </a>
      </div>
      <MyGroupsList groups={groups.slice(0, 1)} t={t} locale={locale} />
      {groups.length > 1 && (
        <div class="my-groups-more">
          <a class="button button-secondary" href="/groups">{t("my_groups.see_more")}</a>
        </div>
      )}
    </section>
  );
}

function MyGroupsList({ groups, t, locale = "en" }: MyGroupsProps) {
  if (groups.length === 0) return <p class="muted my-groups-empty">{t("my_groups.empty")}</p>;

  return (
    <ul class="my-groups-list">
      {groups.map((group) => (
        <li key={group.id}>
          <a class="my-group-item" href={`/g/${group.id}`}>
            <span class="my-group-title">
              <strong>{group.title}</strong>
              {group.role === "leader" && <span class="member-role">{t("group.leader")}</span>}
            </span>
            <span class="my-group-meta">
              <span>{t("receipt.due_date", { date: formatReceiptDate(group.dueDate, locale) })}</span>
              <span>
                {t("my_groups.summary", {
                  members: group.memberCount,
                  done: group.doneTasks,
                  total: group.totalTasks,
                })}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
