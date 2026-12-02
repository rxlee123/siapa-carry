import type { Account } from "../auth/accounts.ts";
import type { AccountGroupSummary } from "../groups/store.ts";
import { instance } from "../instance.ts";
import type { Locale, Translate } from "../types.ts";
import { Layout } from "./layout.tsx";
import { MyGroupsPreview } from "./my-groups.tsx";

export type LandingPageProps = {
  locale: Locale;
  t: Translate;
  account: Account | null;
  groups?: AccountGroupSummary[];
};

export function LandingPage({ locale, t, account, groups = [] }: LandingPageProps) {
  return (
    <Layout locale={locale} t={t} account={account}>
      <section class="hero">
        <div class="hero-grid">
          <div class="hero-copy">
            <h1>{instance.name}</h1>
            <p class="lead">{t("app.tagline")}</p>
            <div class="actions">
              <form method="post" action="/sample" class="tutorial-only" data-sample-start data-request-error={t("error.internal")}>
                <button class="button button-primary" type="submit">{t("landing.try_sample")}</button>
              </form>
              <a class="button button-secondary" href="/new">
                {t("landing.start")}
              </a>
            </div>
            <p class="form-feedback" role="status" data-sample-feedback />
          </div>

          <aside class="hero-preview tutorial-only" aria-hidden="true">
            <div class="hero-preview-head">
              <span class="hero-preview-title">{t("effort.heading")}</span>
              <span class="hero-preview-total">{t("effort.total", { points: 16 })}</span>
            </div>
            <svg class="effort-bar hero-preview-bar" viewBox="0 0 100 10" preserveAspectRatio="none">
              <rect class="effort-color-0" x="0" y="0" width="25" height="10" />
              <rect class="effort-color-1" x="25" y="0" width="25" height="10" />
              <rect class="effort-color-2" x="50" y="0" width="25" height="10" />
              <rect class="effort-color-3" x="75" y="0" width="25" height="10" />
            </svg>
            <ul class="hero-preview-list">
              <li>
                <span class="effort-swatch effort-color-0" />
                <span class="hero-preview-name">Aisyah</span>
                <span class="hero-preview-share">25%</span>
              </li>
              <li>
                <span class="effort-swatch effort-color-1" />
                <span class="hero-preview-name">Wei Jie</span>
                <span class="hero-preview-share">25%</span>
              </li>
              <li>
                <span class="effort-swatch effort-color-2" />
                <span class="hero-preview-name">Priya</span>
                <span class="hero-preview-share">25%</span>
              </li>
              <li>
                <span class="effort-swatch effort-color-3" />
                <span class="hero-preview-name">Amirul</span>
                <span class="hero-preview-share">25%</span>
              </li>
            </ul>
          </aside>
        </div>
      </section>

      {account && <MyGroupsPreview groups={groups} t={t} />}

      <ol class="steps tutorial-only">
        <li class="step-card">
          <span class="step-num" aria-hidden="true">
            1
          </span>
          <p>{t("landing.step_upload")}</p>
        </li>
        <li class="step-card">
          <span class="step-num" aria-hidden="true">
            2
          </span>
          <p>{t("landing.step_share")}</p>
        </li>
        <li class="step-card">
          <span class="step-num" aria-hidden="true">
            3
          </span>
          <p>{t("landing.step_receipt")}</p>
        </li>
      </ol>
    </Layout>
  );
}
