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

const SAMPLE_RECEIPT_MEMBERS = [
  { name: "Aisyah", pts: 14, share: 35, barClass: "share-bar-100" },
  { name: "Wei Jie", pts: 11, share: 28, barClass: "share-bar-79" },
  { name: "Priya", pts: 10, share: 25, barClass: "share-bar-71" },
  { name: "Amirul", pts: 5, share: 12, barClass: "share-bar-36" },
];

function SampleReceiptCard({ t }: { t: Translate }) {
  return (
    <aside class="sample-wrap tutorial-only" aria-hidden="true">
      <span class="sample-tag">{t("sample.badge")}</span>
      <div class="receipt mini">
        <div class="r-center">
          <div class="r-brand">{instance.name}</div>
          <div class="r-heading">{t("receipt.title")}</div>
          <div class="r-title">{t("landing.cover_subject_value")}</div>
        </div>
        <hr class="r-sep" />
        <table class="r-table">
          <thead>
            <tr>
              <th>{t("group.members")}</th>
              <th class="num">{t("task.effort")}</th>
              <th class="num">%</th>
            </tr>
          </thead>
          <tbody>
            {SAMPLE_RECEIPT_MEMBERS.map((member, index) => (
              <tr key={member.name}>
                <td>
                  <span class={`name-label effort-color-${index}`}>
                    <span class="glyph" />
                    <span class="nm">{member.name}</span>
                  </span>
                  <span class={`share-bar effort-color-${index} ${member.barClass}`} />
                </td>
                <td class="num">{member.pts}</td>
                <td class="num">{member.share}%</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>{t("effort.total", { points: 40 })}</td>
              <td class="num">40</td>
              <td class="num">100%</td>
            </tr>
          </tfoot>
        </table>
        <div class="r-barcode" />
        <div class="r-center r-foot">{t("landing.cover_note")}</div>
      </div>
    </aside>
  );
}

function HeroHeading() {
  const parts = instance.name.trim().split(/\s+/);
  if (parts.length < 2) return <h1>{instance.name}</h1>;
  const last = parts.pop()!;
  return (
    <h1>
      {parts.join(" ")} <span class="hl">{last}</span>
    </h1>
  );
}

export function LandingPage({ locale, t, account, groups = [] }: LandingPageProps) {
  return (
    <Layout locale={locale} t={t} account={account}>
      <section class="hero">
        <div class="hero-copy">
          <HeroHeading />
          <p class="lead">{t("app.tagline")}</p>
          <div class="actions">
            <form method="post" action="/sample" class="tutorial-only" data-sample-start data-request-error={t("error.internal")}>
              <button class="button button-primary" type="submit">{t("landing.try_sample")}</button>
            </form>
            <a class="button button-secondary" href="/new">{t("landing.start")}</a>
          </div>
          <p class="form-feedback" role="status" data-sample-feedback />
        </div>
        <SampleReceiptCard t={t} />
      </section>

      {account && <MyGroupsPreview groups={groups} t={t} locale={locale} />}

      <section class="how tutorial-only" aria-labelledby="how-heading">
        <h2 id="how-heading">{t("landing.steps_heading")}</h2>
        <ol class="steps">
          {["upload", "share", "receipt"].map((step, index) => (
            <li class="card step-card" key={step}>
              <span class="step-num" aria-hidden="true">{index + 1}</span>
              <p>{t(`landing.step_${step}`)}</p>
            </li>
          ))}
        </ol>
      </section>
    </Layout>
  );
}
