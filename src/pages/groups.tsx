import type { Account } from "../auth/accounts.ts";
import type { GroupFields, GroupState } from "../groups/store.ts";
import { instance } from "../instance.ts";
import type { Locale, Translate } from "../types.ts";
import { Layout } from "./layout.tsx";
import { EffortBar, GroupTasks } from "./tasks.tsx";

type PageProps = { locale: Locale; t: Translate; account: Account | null };

function GroupFieldsForm({ t, group, aiAvailable, allowUpload = true }: { t: Translate; group?: GroupFields; aiAvailable: boolean; allowUpload?: boolean }) {
  const imageBriefs = instance.imageBriefs && aiAvailable;
  return (
    <>
      <div class="field">
        <label for="group-title">{t("group.title")}</label>
        <input id="group-title" type="text" name="title" value={group?.title} maxlength={80} required />
      </div>
      <div class="field">
        <label for="group-due-date">{t("group.due_date")}</label>
        <input id="group-due-date" type="date" name="dueDate" value={group?.dueDate} max="9999-12-31" required />
      </div>
      <div class="field">
        <label for="group-brief">{t("group.brief")}</label>
        <textarea id="group-brief" name="brief" rows={8} maxlength={20000}>{group?.brief ?? ""}</textarea>
      </div>
      {allowUpload && <div class="field">
        <input type="file" accept={imageBriefs ? ".pdf,.docx,image/png,image/jpeg,image/webp" : ".pdf,.docx"} data-brief-file hidden />
        <div class="actions">
          <button type="button" class="button button-secondary" data-brief-upload disabled
            aria-describedby={imageBriefs ? undefined : "brief-images-off"}>
            {t(imageBriefs ? "brief.upload_images" : "brief.upload")}
          </button>
        </div>
        {!imageBriefs && <p id="brief-images-off" class="muted">{t("brief.images_off")}</p>}
        <p class="form-feedback" role="status" data-brief-feedback
          data-extracting={t("brief.extracting")} data-truncated={t("brief.truncated")} />
      </div>}
    </>
  );
}

export function NewGroupPage({ locale, t, account, aiAvailable }: PageProps & { aiAvailable: boolean }) {
  const title = t("landing.start");
  return (
    <Layout locale={locale} t={t} account={account} title={title}>
      <div class="group-page">
        <h1>{title}</h1>
        <noscript><p class="alert">{t("group.javascript_required")}</p></noscript>
        <form class="card" method="post" action="/api/groups" data-group-form="create" data-request-error={t("error.internal")}>
          <GroupFieldsForm t={t} aiAvailable={aiAvailable} />
          <button class="button button-primary" type="submit" disabled>{t("group.create")}</button>
          <p class="form-feedback" role="status" data-group-form-feedback />
        </form>
      </div>
    </Layout>
  );
}

function SampleGuide({ t, path, signedIn, canActAsSample }: {
  t: Translate; path: string; signedIn: boolean; canActAsSample: boolean;
}) {
  return (
    <section class="card sample-guide" aria-labelledby="sample-guide-heading">
      <h2 id="sample-guide-heading">{t("sample.guide")}</h2>
      <ol class="sample-steps">
        <li><a href="#sample-tasks">{t("sample.step_split", { split: t("split.suggest") })}</a></li>
        <li>{t("sample.step_finish")}{canActAsSample && <> <a href="#sample-actor">{t("sample.switch_member")}</a></>}</li>
        <li><a href={`${path}/receipt`}>{t("sample.step_receipt")}</a></li>
      </ol>
      <a class="button button-secondary" href={signedIn ? "/new" : "/login?next=/new"}>{t("sample.start_own")}</a>
    </section>
  );
}

export function GroupPage({ locale, t, account, state, groupUrl, canActAsSample }: PageProps & {
  state: GroupState; groupUrl: string; canActAsSample: boolean;
}) {
  const { group, members, tasks, effort, splitSummary, events, viewer, ai } = state;
  const path = "/g/" + group.id;
  const apiPath = "/api/groups/" + group.id;
  return (
    <Layout locale={locale} t={t} account={account} title={group.title}>
      <div class="group-page" data-group-page={apiPath} data-request-error={t("error.internal")}
        data-sample-member={canActAsSample ? viewer.memberId ?? undefined : undefined}
        data-signed-in={String(viewer.signedIn)} data-is-member={String(viewer.isMember)} data-is-leader={String(viewer.isLeader)}>
        <header>
          {group.isSample && <p class="sample-badge" title={t("group.sample")}>{t("sample.badge")}</p>}
          <h1>{group.title}</h1>
          <p>{t("group.due_date")}{" · "}<time datetime={group.dueDate}>{group.dueDate}</time></p>
          {!viewer.signedIn && !group.isSample && (
            <a class="button button-primary" href={"/login?next=" + path}>{t("group.sign_in_to_join")}</a>
          )}
          {viewer.signedIn && !viewer.isMember && !group.isSample && (
            <button type="button" class="button button-primary" data-group-join disabled>
              {t("group.join")}
            </button>
          )}
          <p class="form-feedback" role="status" data-group-feedback />
        </header>

        {group.isSample && <SampleGuide t={t} path={path} signedIn={viewer.signedIn} canActAsSample={canActAsSample} />}

        <section class="card">
          <div class="field">
            <label for="group-link">{t("group.link")}</label>
            <input id="group-link" type="url" value={groupUrl} readonly data-group-link />
          </div>
          <div class="actions">
            <button type="button" class="button button-secondary" data-copy-link disabled
              data-copied={t("group.link_copied")} data-copy-manually={t("group.copy_manually")}>
              {t("group.copy_link")}
            </button>
            <a class="button button-secondary" href={`${path}/receipt`}>{t("receipt.view")}</a>
          </div>
          <p class="form-feedback" role="status" data-copy-feedback />
        </section>

        <section class="card">
          <h2>{t("group.brief")}</h2>
          {group.brief ? (
            <>
              <div id="brief-text" class="brief-text" data-brief-text>{group.brief}</div>
              <button type="button" class="button button-secondary brief-toggle" hidden data-brief-toggle
                aria-controls="brief-text" aria-expanded="false"
                data-show-more={t("brief.show_more")} data-show-less={t("brief.show_less")}>
                {t("brief.show_more")}
              </button>
            </>
          ) : <p class="muted">{t("brief.empty")}</p>}
        </section>

        <section class="card">
          <h2>{t("group.members")}</h2>
          <ul class="group-list" data-group-members data-leader={t("group.leader")} data-remove={t("group.remove_member")}>
            {members.map((member) => (
              <li class="member-row" key={member.id}>
                <span>{member.displayName}{member.role === "leader" && <small class="member-role">{t("group.leader")}</small>}</span>
                {viewer.isLeader && member.role !== "leader" && (
                  <button type="button" class="button button-secondary" data-remove-member={member.id} disabled>
                    {t("group.remove_member")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p class="form-feedback" role="status" data-member-feedback />
        </section>

        <EffortBar effort={effort} t={t} />
        {canActAsSample && (
          <form id="sample-view" class="card sample-switcher" method="get" action={`${path}#sample-view`} data-sample-switcher>
            <label class="field" for="sample-actor">
              <span>{t("sample.viewing_as")}</span>
              <select id="sample-actor" name="as">
                {members.map((member) => (
                  <option key={member.id} value={member.id} selected={member.id === viewer.memberId}>{member.displayName}</option>
                ))}
              </select>
            </label>
            <button class="button button-secondary" type="submit">{t("sample.switch_member")}</button>
          </form>
        )}
        <GroupTasks tasks={tasks} viewer={viewer} members={members} splitSummary={splitSummary} t={t}
          isSample={group.isSample} draft={ai.available && !group.isSample ? ai : null} />

        <section class="card">
          <h2>{t("group.change_log")}</h2>
          <p class="muted" data-events-empty hidden={events.length > 0}>{t("group.no_events")}</p>
          <ol class="group-list" data-group-events>
            {events.map((event) => (
              <li key={event.id}>
                {event.message}{" · "}<time class="muted" datetime={event.createdAt} data-local-time>{event.createdAt}</time>
              </li>
            ))}
          </ol>
        </section>

        {viewer.isLeader && (
          <>
            <details class="card">
              <summary>{t("group.edit")}</summary>
              <form method="post" action={apiPath} data-group-form="edit" data-request-error={t("error.internal")}>
                <GroupFieldsForm t={t} group={group} aiAvailable={ai.available} allowUpload={!group.isSample} />
                <button class="button button-primary" type="submit" disabled>{t("group.save")}</button>
                <p class="form-feedback" role="status" data-group-form-feedback />
              </form>
            </details>
            <details class="card">
              <summary>{t("group.delete")}</summary>
              <form method="post" action={apiPath} data-group-delete>
                <div class="field">
                  <label for="confirm-title">{t("group.confirm_title", { title: group.title })}</label>
                  <input id="confirm-title" type="text" name="confirmTitle" autocomplete="off" required />
                </div>
                <button type="submit" class="button button-danger" disabled>{t("group.delete")}</button>
                <p class="form-feedback" role="status" data-delete-feedback />
              </form>
            </details>
          </>
        )}
      </div>
    </Layout>
  );
}
