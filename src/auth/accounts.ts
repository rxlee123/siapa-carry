import type { Database } from "bun:sqlite";
import { ApiError } from "../http/errors.ts";
import { translator } from "../i18n.ts";
import type { Deps, Translate } from "../types.ts";

export type Provider = "google" | "microsoft" | "dev";

export type Account = {
  id: number;
  provider: Provider;
  displayName: string;
  createdAt: string;
};

type AccountRow = { id: number; provider: Provider; display_name: string; created_at: string };

const toAccount = (row: AccountRow): Account => ({
  id: row.id,
  provider: row.provider,
  displayName: row.display_name,
  createdAt: row.created_at,
});

// Reject control and format characters, including line and paragraph separators.
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const EMAIL_LIKE = /[^\s@]+@[^\s@]+/u;

/** Returns the cleaned display name (1–40 characters), or null when it isn't valid. */
export function normalizeDisplayName(input: unknown): string | null {
  if (typeof input !== "string" || CONTROL.test(input)) return null;
  const name = input.normalize("NFC").replace(/\s+/g, " ").trim();
  if (name.length < 1 || [...name].length > 40 || EMAIL_LIKE.test(name)) return null;
  return name;
}

/** The default display name from a provider profile: the first word of given_name, else of name. */
export function defaultDisplayName(
  profile: { given_name?: unknown; name?: unknown },
  t: Translate = translator("en"),
): string {
  for (const value of [profile.given_name, profile.name]) {
    if (typeof value !== "string") continue;
    const first = normalizeDisplayName(value.trim().split(/\s+/)[0] ?? "");
    if (first) return first;
  }
  return t("account.student");
}

/**
 * Finds the account for (provider, subject), or creates it with `displayName`.
 * An existing account keeps the display name its owner chose.
 */
export function findOrCreateAccount(
  deps: Pick<Deps, "db" | "now">,
  input: { provider: Provider; subject: string; displayName: string },
): Account {
  const now = deps.now().toISOString();
  const existing = deps.db
    .query<AccountRow, { provider: string; subject: string }>(
      "SELECT id, provider, display_name, created_at FROM accounts WHERE provider = $provider AND subject = $subject",
    )
    .get({ provider: input.provider, subject: input.subject });
  if (existing) {
    deps.db.query("UPDATE accounts SET last_seen_at = $now WHERE id = $id").run({ now, id: existing.id });
    return toAccount(existing);
  }
  const row = deps.db
    .query<AccountRow, { provider: string; subject: string; name: string; now: string }>(
      `INSERT INTO accounts (provider, subject, display_name, created_at, last_seen_at)
       VALUES ($provider, $subject, $name, $now, $now)
       RETURNING id, provider, display_name, created_at`,
    )
    .get({ provider: input.provider, subject: input.subject, name: input.displayName, now })!;
  return toAccount(row);
}

export function getAccount(db: Database, id: number): Account | null {
  const row = db
    .query<AccountRow, { id: number }>("SELECT id, provider, display_name, created_at FROM accounts WHERE id = $id")
    .get({ id });
  return row ? toAccount(row) : null;
}

export function renameAccount(db: Database, id: number, rawName: unknown): Account {
  const name = normalizeDisplayName(rawName);
  if (!name) throw new ApiError(400, "invalid_display_name", "error.invalid_display_name");
  db.query("UPDATE accounts SET display_name = $name WHERE id = $id").run({ name, id });
  return getAccount(db, id)!;
}

/**
 * Deletes the account and its sessions. Its Member rows stay, with account_id
 * set to NULL, so Groups keep their history and show "Former member".
 */
export function deleteAccount(db: Database, id: number): void {
  db.query("DELETE FROM accounts WHERE id = $id").run({ id });
}
