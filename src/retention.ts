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

  return db.transaction(() => {
    // Cascade deletes also count toward `changes`, so measure the rows this
    // table actually lost instead of trusting the DELETE's return value.
    const deleteAndCount = (sql: string, params: Record<string, string>): number => {
      const table = /^DELETE FROM (\w+)/.exec(sql)![1];
      const before = db.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count;
      db.query(sql).run(params);
      const after = db.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count;
      return before - after;
    };
    return {
      groups: deleteAndCount("DELETE FROM groups WHERE is_sample = 0 AND due_date < $cutoffDate", { cutoffDate }),
      sampleGroups: deleteAndCount("DELETE FROM groups WHERE is_sample = 1 AND created_at < $sampleCutoffIso", { sampleCutoffIso }),
      sessions: deleteAndCount("DELETE FROM sessions WHERE expires_at <= $nowIso", { nowIso }),
      aiCalls: deleteAndCount("DELETE FROM ai_calls WHERE created_at < $aiCallsCutoffIso", { aiCallsCutoffIso }),
    };
  }).immediate();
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
