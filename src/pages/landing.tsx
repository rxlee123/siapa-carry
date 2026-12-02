import type { Account } from "../auth/accounts.ts";
import { instance } from "../instance.ts";
import type { Locale, Translate } from "../types.ts";
import { Layout } from "./layout.tsx";

export type LandingPageProps = {
  locale: Locale;
  t: Translate;
  account: Account | null;
};

export function LandingPage({ locale, t, account }: LandingPageProps) {
  return (
    <Layout locale={locale} t={t} account={account}>
      <section class="hero">
        <h1>{instance.name}</h1>
        <p class="lead">{t("app.tagline")}</p>
        <div class="actions">
          <form method="post" action="/sample" data-sample-start data-request-error={t("error.internal")}>
            <button class="button button-primary" type="submit">{t("landing.try_sample")}</button>
          </form>
          <a class="button button-secondary" href="/new">
            {t("landing.start")}
          </a>
        </div>
        <p class="form-feedback" role="status" data-sample-feedback />
      </section>

      <ol class="steps">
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
