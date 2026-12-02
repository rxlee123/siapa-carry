import type { AccountGroupSummary } from "../groups/store.ts";
import type { Translate } from "../types.ts";

export function MyGroupsSection({ groups, t }: { groups: AccountGroupSummary[]; t: Translate }) {
  return (
    <section class="card my-groups" id="my-groups" data-my-groups>
      <div class="my-groups-head">
        <h2>{t("my_groups.heading")}</h2>
        <a class="button button-secondary my-groups-new" href="/new">
          {t("landing.start")}
        </a>
      </div>
      {groups.length === 0 ? (
        <p class="muted my-groups-empty">{t("my_groups.empty")}</p>
      ) : (
        <ul class="my-groups-list">
          {groups.map((group) => (
            <li key={group.id}>
              <a class="my-group-item" href={`/g/${group.id}`}>
                <span class="my-group-title">
                  <strong>{group.title}</strong>
                  {group.role === "leader" && <span class="member-role">{t("group.leader")}</span>}
                </span>
                <span class="my-group-meta">
                  <span>{t("receipt.due_date", { date: group.dueDate })}</span>
                  <span aria-hidden="true">·</span>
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
      )}
    </section>
  );
}
