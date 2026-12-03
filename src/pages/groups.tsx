import type { Account } from "../auth/accounts.ts";
import type { GroupFields, GroupState, LecturerLink } from "../groups/store.ts";
import { instance } from "../instance.ts";
import { formatReceiptDate } from "../receipt.ts";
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

function LecturerBanner({ link, t }: { link: LecturerLink; t: Translate }) {
  return (
    <section class="card lecturer-banner" hidden={!link.on} data-lecturer-banner>
      <p role="status">
        <strong>{t("lecturer.visible")}</strong>{" "}
        <span data-lecturer-unopened hidden={Boolean(link.lastOpenedAt)}>{t("lecturer.not_opened")}</span>
        <span data-lecturer-opened hidden={!link.lastOpenedAt}>
          {t("lecturer.last_opened")}{" "}<time data-local-time datetime={link.lastOpenedAt ?? undefined}>{link.lastOpenedAt}</time>
        </span>
      </p>
      <div class="lecturer-prompt" hidden={!link.showNamePrompt} data-lecturer-prompt>
        <a href="/me">{t("lecturer.name_prompt")}</a>
        <button type="button" class="button button-secondary" disabled data-lecturer-dismiss>{t("lecturer.dismiss")}</button>
      </div>
      <p class="form-feedback" role="status" data-lecturer-prompt-feedback />
    </section>
  );
}

function LecturerControls({ link, t }: { link: LecturerLink; t: Translate }) {
  return (
    <section class="card" data-lecturer-controls>
      <h2>{t("lecturer.link")}</h2>
      <p class="muted">{t("lecturer.explainer")}</p>
      <div class="field" hidden={!link.on} data-lecturer-url-field>
        <label for="lecturer-url">{t("lecturer.link")}</label>
        <input id="lecturer-url" type="url" value={link.url ?? ""} readonly data-lecturer-url />
      </div>
      <div class="actions">
        <button type="button" class="button button-secondary" disabled data-lecturer-toggle data-on={String(link.on)}
          data-turn-on={t("lecturer.turn_on")} data-turn-off={t("lecturer.turn_off")}>
          {t(link.on ? "lecturer.turn_off" : "lecturer.turn_on")}
        </button>
        <button type="button" class="button button-secondary" hidden={!link.on} disabled data-lecturer-copy
          data-copied={t("lecturer.copied")} data-copy-manually={t("lecturer.copy_manually")}>{t("lecturer.copy_link")}</button>
      </div>
      <p class="form-feedback" role="status" data-lecturer-feedback />
    </section>
  );
}

export function GroupPage({ locale, t, account, state, groupUrl, canActAsSample }: PageProps & {
  state: GroupState; groupUrl: string; canActAsSample: boolean;
}) {
  const { group, members, tasks, effort, splitSummary, events, viewer, ai, lecturerLink } = state;
  const path = "/g/" + group.id;
  const apiPath = "/api/groups/" + group.id;
  return (
    <Layout locale={locale} t={t} account={account} title={group.title}>
      <div class="group-page" data-group-page={apiPath} data-request-error={t("error.internal")}
        data-sample-member={canActAsSample ? viewer.memberId ?? undefined : undefined}
        data-signed-in={String(viewer.signedIn)} data-is-member={String(viewer.isMember)} data-is-leader={String(viewer.isLeader)}>
        {viewer.isMember && <LecturerBanner link={lecturerLink} t={t} />}
        <header class="group-hero">
          <div class="group-label">
            {group.isSample && <p class="sample-badge" title={t("group.sample")}>{t("sample.badge")}</p>}
            <h1 data-group-title>{group.title}</h1>
            <p class="group-due"><span>{t("group.due_date")}</span> <time datetime={group.dueDate} data-group-due-date>{formatReceiptDate(group.dueDate, locale)}</time></p>
          </div>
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

        <div class="group-layout">
          <div class="group-main">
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

            <section class="card log-card">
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
          </div>
          <aside class="group-side">
            <section class="card share-card">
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
            {viewer.isLeader && !group.isSample && <LecturerControls link={lecturerLink} t={t} />}
            <section class="card members-card">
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
            <section class="card brief-card">
              <h2>{t("group.brief")}</h2>
              <div id="brief-text" class="brief-text" data-brief-text hidden={!group.brief}>{group.brief}</div>
              <button type="button" class="button button-secondary brief-toggle" hidden data-brief-toggle
                aria-controls="brief-text" aria-expanded="false"
                data-show-more={t("brief.show_more")} data-show-less={t("brief.show_less")}>
                {t("brief.show_more")}
              </button>
              <p class="muted" data-brief-empty hidden={Boolean(group.brief)}>{t("brief.empty")}</p>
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
                <details class="card danger-zone">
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
          </aside>
        </div>
      </div>
    </Layout>
  );
}
