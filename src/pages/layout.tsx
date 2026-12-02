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
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/style.css" />
        <script src="/app.js" defer />
        {moduleScript && <script src={moduleScript} type="module" />}
      </head>
      <body>
        <header class="site-header">
          <div class="container header-inner">
            <a class="brand" href="/">
              <img class="brand-icon" src="/icon.svg" alt="" width={28} height={28} />
              <span>{instance.name}</span>
            </a>
            {!hideAccountNav && <nav class="header-nav" aria-label={instance.name}>
              {account ? (
                <a class="nav-link" href="/me" data-account-name>
                  {account.displayName}
                </a>
              ) : (
                <a class="nav-link" href="/login">
                  {t("nav.sign_in")}
                </a>
              )}
            </nav>}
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
