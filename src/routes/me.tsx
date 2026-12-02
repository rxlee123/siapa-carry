import { Hono } from "hono";
import { z } from "zod";
import { deleteAccount, renameAccount } from "../auth/accounts.ts";
import { endSession, redirectToLogin, requireAccount } from "../auth/session.ts";
import { listAccountGroups } from "../groups/store.ts";
import { ApiError } from "../http/errors.ts";
import { readJson } from "../http/validate.ts";
import { MePage } from "../pages/me.tsx";
import type { AppEnv } from "../types.ts";

const renameSchema = z.object({ displayName: z.unknown().optional() });
export const meRoute = new Hono<AppEnv>();

meRoute.get("/me", (c) => {
  const account = c.get("account");
  if (!account) return redirectToLogin(c);
  const groups = listAccountGroups(c.get("deps").db, account.id, 2);
  return c.html(<MePage locale={c.get("locale")} t={c.get("t")} account={account} groups={groups} />);
});

meRoute.patch("/api/me", async (c) => {
  const { id } = requireAccount(c);
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new ApiError(415, "bad_content_type", "error.bad_content_type");

  const { displayName } = await readJson(c, renameSchema);
  const account = renameAccount(c.get("deps").db, id, displayName);
  return c.json({ account });
});

meRoute.delete("/api/me", (c) => {
  const { id } = requireAccount(c);
  deleteAccount(c.get("deps").db, id);
  endSession(c);
  return c.json({ ok: true });
});
