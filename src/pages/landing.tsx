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
  { name: "Aisyah", pts: 14, share: 35, barClass: "share-bar-100", shape: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16Z" },
  { name: "Wei Jie", pts: 11, share: 28, barClass: "share-bar-79", shape: "M12 3.5 21 19.5H3Z" },
  { name: "Priya", pts: 10, share: 25, barClass: "share-bar-71", shape: "M5 5h14v14H5Z" },
  { name: "Amirul", pts: 5, share: 13, barClass: "share-bar-36", shape: "M12 2.5 21.5 12 12 21.5 2.5 12Z" },
];

function SampleReceiptCard({ t }: { t: Translate }) {
  return (
    <aside class="sample-wrap tutorial-only" aria-hidden="true">
      <span class="sample-tag">{t("sample.badge")}</span>
      <div class="receipt mini">
        <div class="r-center">
          <div class="r-brand">{instance.name}</div>
          <div class="r-heading">{t("landing.sample_receipt_heading")}</div>
          <div class="r-title">{t("landing.sample_receipt_title")}</div>
        </div>
        <hr class="r-sep" />
        <table class="r-table">
          <thead>
            <tr>
              <th>{t("landing.sample_receipt_member")}</th>
              <th class="num">{t("landing.sample_receipt_pts")}</th>
              <th class="num">{t("landing.sample_receipt_share")}</th>
            </tr>
          </thead>
          <tbody>
            {SAMPLE_RECEIPT_MEMBERS.map((member, index) => (
              <tr key={member.name}>
                <td>
                  <span class={`name-label effort-color-${index}`}>
                    <span class="glyph">
                      <svg viewBox="0 0 24 24">
                        <path fill="currentColor" d={member.shape} />
                      </svg>
                    </span>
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
              <td>{t("landing.sample_receipt_total")}</td>
              <td class="num">40</td>
              <td class="num">100%</td>
            </tr>
          </tfoot>
        </table>
        <div class="r-barcode" />
        <div class="r-center r-foot">{t("landing.sample_receipt_foot")}</div>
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
          <p class="lead">{t("landing.lede")}</p>
          <div class="actions">
            <a class="button button-primary" href="/new">
              <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M12 2.5c.6 4.3 2.7 6.4 7 7-4.3.6-6.4 2.7-7 7-.6-4.3-2.7-6.4-7-7 4.3-.6 6.4-2.7 7-7Zm6.5 12c.3 2 1.2 2.9 3 3.2-1.8.3-2.7 1.2-3 3.2-.3-2-1.2-2.9-3-3.2 1.8-.3 2.7-1.2 3-3.2Z" />
              </svg>
              {t("landing.start")}
            </a>
            <form method="post" action="/sample" class="tutorial-only" data-sample-start data-request-error={t("error.internal")}>
              <button class="button button-secondary" type="submit">{t("landing.try_sample")}</button>
            </form>
          </div>
          <p class="hero-note">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.5l5 5 10-11" />
            </svg>
            {t("landing.hero_note")}
          </p>
          <p class="form-feedback" role="status" data-sample-feedback />
        </div>
        <SampleReceiptCard t={t} />
      </section>

      {account && <MyGroupsPreview groups={groups} t={t} locale={locale} />}

      <section class="how tutorial-only" aria-label={t("landing.steps_heading")}>
        <ol class="steps">
          {["upload", "share", "receipt"].map((step, index) => (
            <li class="card step-card" key={step}>
              <h3>
                <span class="step-num" aria-hidden="true">{index + 1}</span>
                <span>{t(`landing.step_${step}_title`)}</span>
              </h3>
              <p>{t(`landing.step_${step}`)}</p>
            </li>
          ))}
        </ol>
      </section>
    </Layout>
  );
}
