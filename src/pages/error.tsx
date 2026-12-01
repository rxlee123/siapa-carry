import type { Context } from "hono";
import { translator } from "../i18n.ts";
import type { AppEnv } from "../types.ts";
import { Layout } from "./layout.tsx";

export function renderErrorPage(c: Context<AppEnv>, status: number, message: string): Response | Promise<Response> {
  const locale = c.get("locale") ?? "en";
  const t = c.get("t") ?? translator(locale);
  const account = c.get("account") ?? null;

  return c.html(
    <Layout locale={locale} t={t} account={account} title={t("error.page_title")}>
      <section class="card error-box">
        <p class="error-status">{status}</p>
        <h1>{t("error.page_title")}</h1>
        <p class="muted">{message}</p>
        <div class="actions">
          <a class="button button-secondary" href="/">
            {t("common.back_home")}
          </a>
        </div>
      </section>
    </Layout>,
    status as 400,
  );
}
