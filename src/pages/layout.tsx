import type { Child } from "hono/jsx";
import type { Account } from "../auth/accounts.ts";
import { instance } from "../instance.ts";
import type { Locale, Translate } from "../types.ts";

export type LayoutProps = {
  locale: Locale;
  t: Translate;
  account: Account | null;
  hideAccountNav?: boolean;
  title?: string;
  moduleScript?: string;
  children: Child;
};

export function Layout({ locale, t, account, hideAccountNav, title, moduleScript, children }: LayoutProps) {
  const pageTitle = title ? `${title} · ${instance.name}` : instance.name;

  return (
    <html lang={locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{pageTitle}</title>
        <meta name="description" content={t("app.tagline")} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/style.css" />
        <script src="/app.js" defer />
        {moduleScript && <script src={moduleScript} type="module" />}
      </head>
      <body>
        <header class="site-header">
          <div class="container header-inner">
            <a class="brand brand-label" href="/">
              <span class="brand-caption" aria-hidden="true">Name</span>
              <span class="brand-name">{instance.name}</span>
            </a>
            <div class="header-actions">
              <button
                type="button"
                class="nav-link theme-toggle"
                data-theme-toggle
                data-label-dark={t("nav.theme_dark")}
                data-label-light={t("nav.theme_light")}
                aria-label={t("nav.theme_dark")}
                title={t("nav.theme_dark")}
              >
                <svg class="theme-icon theme-icon-moon" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
                <svg class="theme-icon theme-icon-sun" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                </svg>
              </button>
              <details class="settings-menu" data-settings-menu>
                <summary
                  class="nav-link settings-toggle"
                  aria-label={t("nav.settings")}
                  title={t("nav.settings")}
                >
                  <svg class="settings-icon" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </summary>
                <div class="settings-panel">
                  <p class="settings-title">{t("nav.settings")}</p>
                  <button
                    type="button"
                    class="settings-switch-row"
                    role="switch"
                    aria-checked="false"
                    data-tutorial-toggle
                  >
                    <span class="settings-switch-copy">
                      <strong>{t("settings.hide_tutorial")}</strong>
                      <span class="muted">{t("settings.hide_tutorial_hint")}</span>
                    </span>
                    <span class="settings-switch-track" aria-hidden="true">
                      <span class="settings-switch-thumb" />
                    </span>
                  </button>
                </div>
              </details>
              {!hideAccountNav && <nav class="header-nav" aria-label={instance.name}>
                {account ? (
                  <>
                    <a class="nav-link" href="/groups">
                      {t("my_groups.heading")}
                    </a>
                    <a class="nav-link" href="/me" data-account-name>
                      {account.displayName}
                    </a>
                  </>
                ) : (
                  <a class="nav-link" href="/login">
                    {t("nav.sign_in")}
                  </a>
                )}
              </nav>}
            </div>
          </div>
        </header>

        <main class="container site-main">{children}</main>

        <footer class="site-footer">
          <div class="container footer-inner">
            <span class="footer-brand">{instance.name}</span>
            <nav class="footer-links">
              <a href="/privacy">{t("footer.privacy")}</a>
              <a href={instance.sourceUrl} rel="noopener noreferrer" target="_blank">
                {t("footer.source")}
              </a>
              <span class="footer-language" data-language-switch data-current-lang={locale}>
                <span class="footer-language-label">{t("footer.language")}:</span>
                <button type="button" class="footer-language-option" data-lang="en" lang="en">
                  {t("footer.language.en")}
                </button>
                <span aria-hidden="true">|</span>
                <button type="button" class="footer-language-option" data-lang="ms" lang="ms">
                  {t("footer.language.ms")}
                </button>
              </span>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
