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

// Made-up Members on the hero's exercise book. Equal points show what a fair split looks like.
const COVER_MEMBERS = ["Aisyah", "Wei Jie", "Priya", "Amirul"];

function HeroBook({ t }: { t: Translate }) {
  return (
    <aside class="hero-book tutorial-only" aria-hidden="true">
      <div class="book">
        <div class="book-label">
          <p class="book-line">
            <span>{t("landing.cover_subject")}</span>
            <strong>{t("landing.cover_subject_value")}</strong>
          </p>
          <p class="book-line">
            <span>{t("landing.cover_due")}</span>
            <strong>{t("landing.cover_due_value")}</strong>
          </p>
          <ul class="book-split">
            {COVER_MEMBERS.map((name, index) => (
              <li key={name}>
                <span class="book-name">{name}</span>
                <span class="book-stroke-track">
                  <span class={`book-stroke effort-color-${index}`} />
                </span>
                <span class="book-points">{t("landing.cover_points", { points: 4 })}</span>
              </li>
            ))}
          </ul>
          <p class="book-note">{t("landing.cover_note")}</p>
        </div>
      </div>
    </aside>
  );
}

export function LandingPage({ locale, t, account, groups = [] }: LandingPageProps) {
  return (
    <Layout locale={locale} t={t} account={account}>
      <section class="hero">
        <div class="hero-copy">
          <h1>{instance.name}</h1>
          <p class="lead">{t("app.tagline")}</p>
          <div class="actions">
            <form method="post" action="/sample" class="tutorial-only" data-sample-start data-request-error={t("error.internal")}>
              <button class="button button-primary" type="submit">{t("landing.try_sample")}</button>
            </form>
            <a class="button button-secondary" href="/new">{t("landing.start")}</a>
          </div>
          <p class="form-feedback" role="status" data-sample-feedback />
        </div>
        <HeroBook t={t} />
      </section>

      {account && <MyGroupsPreview groups={groups} t={t} locale={locale} />}

      <section class="how tutorial-only" aria-labelledby="how-heading">
        <h2 id="how-heading">{t("landing.steps_heading")}</h2>
        <ol class="steps">
          {["upload", "share", "receipt"].map((step, index) => (
            <li class="step-card" key={step}>
              <span class="step-num" aria-hidden="true">{index + 1}</span>
              <p>{t(`landing.step_${step}`)}</p>
            </li>
          ))}
        </ol>
      </section>
    </Layout>
  );
}
