import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { getCookie } from "hono/cookie";
import { sessionMiddleware } from "./auth/session.ts";
import { errorHandler, notFoundHandler } from "./http/errors.ts";
import { rateLimit } from "./http/rate-limit.ts";
import { requestGuard, requestLogger, securityHeaders } from "./http/security.ts";
import { i18nMiddleware } from "./i18n.ts";
import { renderErrorPage } from "./pages/error.tsx";
import { createAuthRoutes } from "./routes/auth.tsx";
import { createBriefRoutes } from "./routes/briefs.ts";
import { createDraftRoutes } from "./routes/draft.ts";
import { groupRoutes } from "./routes/groups.tsx";
import { healthzRoute } from "./routes/healthz.ts";
import { landingRoute } from "./routes/landing.tsx";
import { lecturerApiRoutes, lecturerViewRoute } from "./routes/lecturer.tsx";
import { meRoute } from "./routes/me.tsx";
import { privacyRoute } from "./routes/privacy.tsx";
import { receiptRoute } from "./routes/receipt.tsx";
import { createSampleRoutes } from "./routes/sample.ts";
import { splitRoutes } from "./routes/split.ts";
import { evidenceFileRoute, taskRoutes } from "./routes/tasks.ts";
import type { AppEnv, Deps } from "./types.ts";

const PUBLIC_DIR = join(import.meta.dir, "..", "public");
const ASSETS_DIR = join(import.meta.dir, "..", "assets");
const MUTATING_API_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
  });
  app.use("*", requestLogger());
  app.use("*", securityHeaders());
  app.use("*", async (c, next) => {
    await next();
    const theme = getCookie(c, "theme");
    const hideTutorial = getCookie(c, "hide_tutorial") === "1";
    const attrs: string[] = [];
    if (theme === "dark" || theme === "light") attrs.push(`data-theme="${theme}"`);
    if (hideTutorial) attrs.push('data-hide-tutorial="1"');
    if (attrs.length > 0 && c.res.headers.get("content-type")?.includes("text/html")) {
      const html = await c.res.text();
      c.res = new Response(html.replace("<html ", `<html ${attrs.join(" ")} `), {
        status: c.res.status,
        headers: c.res.headers,
      });
    }
  });
  app.use("*", i18nMiddleware());
  // The public Lecturer view and uploaded Evidence files never read or update a visitor's session.
  app.route("/", lecturerViewRoute);
  app.route("/", evidenceFileRoute);
  const limitMutations = rateLimit({ name: "api-mutations", limit: 120, windowMs: 60_000 });
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/") && MUTATING_API_METHODS.has(c.req.method)) return limitMutations(c, next);
    await next();
  });
  app.use("*", requestGuard());
  app.use("*", sessionMiddleware());

  app.get("/icon.svg", serveStatic({ root: ASSETS_DIR }));
  app.get("/style.css", serveStatic({ root: PUBLIC_DIR }));
  app.get("/app.js", serveStatic({ root: PUBLIC_DIR }));
  app.get("/receipt-card.js", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/plus-jakarta-sans-latin.woff2", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/shantell-sans-latin.woff2", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/atkinson-hyperlegible-next-latin.woff2", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/atkinson-hyperlegible-mono-latin.woff2", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/kalam-latin-400.woff2", serveStatic({ root: PUBLIC_DIR }));
  app.get("/fonts/kalam-latin-700.woff2", serveStatic({ root: PUBLIC_DIR }));

  app.route("/", healthzRoute);
  app.route("/", landingRoute);
  app.route("/", createSampleRoutes());
  app.route("/", createAuthRoutes());
  app.route("/", meRoute);
  app.route("/", privacyRoute);
  app.route("/", createBriefRoutes());
  app.route("/", groupRoutes);
  app.route("/", splitRoutes);
  app.route("/", createDraftRoutes());
  app.route("/", receiptRoute);
  app.route("/", lecturerApiRoutes);
  app.route("/", taskRoutes);

  app.onError(errorHandler(renderErrorPage));
  app.notFound(notFoundHandler(renderErrorPage));

  return app;
}
