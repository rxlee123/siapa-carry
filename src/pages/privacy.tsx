import { instance } from "../instance.ts";
import { Layout, type LayoutProps } from "./layout.tsx";

export function PrivacyPage({ locale, t, account }: Omit<LayoutProps, "title" | "children">) {
  const aiProvider = instance.aiProviderRegion
    ? t("privacy.provider_with_region", { name: instance.aiProviderName, region: instance.aiProviderRegion })
    : instance.aiProviderName;

  return (
    <Layout locale={locale} t={t} account={account} title={t("footer.privacy")}>
      <div class="account-page">
        <h1>{t("footer.privacy")}</h1>
        <section class="card">
          <h2>{t("privacy.stored_title")}</h2>
          <p class="muted">{t("privacy.stored")}</p>
        </section>
        <section class="card">
          <h2>{t("privacy.never_stored_title")}</h2>
          <p class="muted">{t("privacy.never_stored")}</p>
        </section>
        <section class="card">
          <h2>{t("privacy.location_title")}</h2>
          <p class="muted">{t("privacy.location", { aiProvider })}</p>
          {instance.imageBriefs && <p class="muted">{t("privacy.image_briefs", { aiProvider })}</p>}
        </section>
        <section class="card">
          <h2>{t("privacy.retention_title")}</h2>
          <p class="muted">{t("privacy.retention_groups")}</p>
          <p class="muted">{t("privacy.retention_sessions_calls")}</p>
        </section>
        <section class="card">
          <h2>{t("privacy.delete_title")}</h2>
          <p class="muted">{t("privacy.delete_group")}</p>
          <p class="muted">{t("privacy.delete_account")}</p>
          <a href="/me">{t("privacy.account_link")}</a>
        </section>
        <section class="card">
          <h2>{t("privacy.contact_title")}</h2>
          <p class="muted">{t("privacy.contact")}</p>
          <a href={`mailto:${instance.contactEmail}`}>{instance.contactEmail}</a>
        </section>
      </div>
    </Layout>
  );
}
