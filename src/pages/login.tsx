import type { Account } from "../auth/accounts.ts";
import type { OAuthProvider } from "../auth/oauth.ts";
import type { Locale, Translate } from "../types.ts";
import { Layout } from "./layout.tsx";

type LoginPageProps = {
  locale: Locale;
  t: Translate;
  account: Account | null;
  providers: OAuthProvider[];
  devLogin: boolean;
  failed: boolean;
  next?: string;
};

export function LoginPage({ locale, t, account, providers, devLogin, failed, next }: LoginPageProps) {
  const query = next ? "?" + new URLSearchParams({ next }).toString() : "";

  return (
    <Layout locale={locale} t={t} account={account} title={t("nav.sign_in")}>
      <div class="account-page">
        <h1>{t("nav.sign_in")}</h1>

        {failed && <p class="alert alert-error" role="alert">{t("login.failed")}</p>}

        <section class="card" aria-labelledby="sign-in-privacy">
          <h2 id="sign-in-privacy">{t("login.before_sign_in")}</h2>
          <p class="muted">{t("login.privacy_note")} <a href="/privacy">{t("login.privacy_link")}</a></p>
          {providers.length > 0 && (
            <div class="actions">
              {providers.map((provider) => (
                <a key={provider} class="button button-secondary" href={"/auth/" + provider + query}>
                  {provider === "google" ? t("login.google") : t("login.microsoft")}
                </a>
              ))}
            </div>
          )}
          {providers.length === 0 && !devLogin && <p>{t("login.unavailable")}</p>}
        </section>

        {devLogin && (
          <form class="card" method="post" action="/auth/dev" data-dev-login data-request-error={t("error.internal")}>
            {next && <input type="hidden" name="next" value={next} />}
            <div class="field">
              <label for="dev-name">{t("account.display_name")}</label>
              <input id="dev-name" name="displayName" type="text" autocomplete="given-name" required />
            </div>
            <button class="button button-primary" type="submit">{t("login.dev")}</button>
            <p class="form-feedback" role="status" data-dev-login-feedback />
          </form>
        )}
      </div>
    </Layout>
  );
}
