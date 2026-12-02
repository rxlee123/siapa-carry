import type { Database } from "bun:sqlite";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type RetentionStats = {
  groups: number;
  sampleGroups: number;
  sessions: number;
  aiCalls: number;
};

/** Removes expired records in one transaction. Group history is deleted by foreign key cascades. */
export function runRetentionCleanup(db: Database, now: Date): RetentionStats {
  const nowIso = now.toISOString();
  const cutoffDate = new Date(now.getTime() - 60 * DAY_MS).toISOString().slice(0, 10);
  const sampleCutoffIso = new Date(now.getTime() - DAY_MS).toISOString();
  const aiCallsCutoffIso = new Date(now.getTime() - 2 * DAY_MS).toISOString();

  return db.transaction(() => ({
    groups: db.query("DELETE FROM groups WHERE is_sample = 0 AND due_date < $cutoffDate")
      .run({ $cutoffDate: cutoffDate }).changes,
    sampleGroups: db.query("DELETE FROM groups WHERE is_sample = 1 AND created_at < $sampleCutoffIso")
      .run({ $sampleCutoffIso: sampleCutoffIso }).changes,
    sessions: db.query("DELETE FROM sessions WHERE expires_at <= $nowIso").run({ $nowIso: nowIso }).changes,
    aiCalls: db.query("DELETE FROM ai_calls WHERE created_at < $aiCallsCutoffIso")
      .run({ $aiCallsCutoffIso: aiCallsCutoffIso }).changes,
  })).immediate();
}

export function startRetentionSchedule(db: Database, now: () => Date = () => new Date()): { stop: () => void } {
  const cleanup = () => {
    try {
      runRetentionCleanup(db, now());
    } catch {
      // Do not log database errors or row contents. The next run will retry.
      console.error("[retention] Cleanup failed");
    }
  };

  cleanup();
  const interval = setInterval(cleanup, HOUR_MS);
  interval.unref?.();
  return { stop: () => clearInterval(interval) };
}
