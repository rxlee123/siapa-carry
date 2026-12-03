import type { Account } from "../auth/accounts.ts";
import type { AccountGroupSummary } from "../groups/store.ts";
import type { Locale, Translate } from "../types.ts";
import { Layout } from "./layout.tsx";
import { MyGroupsPreview } from "./my-groups.tsx";

type MePageProps = { locale: Locale; t: Translate; account: Account; groups?: AccountGroupSummary[] };

export function MePage({ locale, t, account, groups = [] }: MePageProps) {
  const title = t("nav.account");
  return (
    <Layout locale={locale} t={t} account={account} title={title}>
      <div class="account-page" data-account-page data-request-error={t("error.internal")}>
        <h1>{title}</h1>
        <noscript><p class="alert">{t("account.javascript_required")}</p></noscript>

        <MyGroupsPreview groups={groups} t={t} locale={locale} />

        <form class="card" method="post" action="/api/me" data-account-rename data-saved={t("account.saved")}>
          <div class="field">
            <label for="account-name">{t("account.display_name")}</label>
            <input id="account-name" name="displayName" type="text" value={account.displayName} required />
          </div>
          <button class="button button-primary" type="submit" disabled>{t("account.save_name")}</button>
          <p class="form-feedback" role="status" data-account-feedback />
        </form>

        <section class="card account-actions">
          <form method="post" action="/auth/logout" data-account-logout>
            <button class="button button-secondary" type="submit">{t("account.sign_out")}</button>
          </form>
          <div>
            <button
              class="button button-danger"
              type="button"
              disabled
              data-account-delete
              data-confirm={t("account.confirm_delete")}
            >
              {t("account.delete")}
            </button>
            <p class="form-feedback" role="status" data-account-feedback />
          </div>
        </section>
      </div>
    </Layout>
  );
}
