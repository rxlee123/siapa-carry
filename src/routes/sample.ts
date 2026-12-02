import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import english from "../../locales/sample.en.json";
import { startSampleSession } from "../auth/sample-session.ts";
import { logGroupEvent } from "../groups/store.ts";
import { TASK_EFFORT_VALUES } from "../groups/tasks.ts";
import { wantsJson } from "../http/errors.ts";
import { rateLimit } from "../http/rate-limit.ts";
import { randomToken } from "../ids.ts";
import type { AppEnv } from "../types.ts";

const contentSchema = z.object({
  title: z.string().min(1).max(80),
  brief: z.string().min(1).max(20_000),
  tasks: z.array(z.object({
    title: z.string().min(1).max(80),
    description: z.string().min(1).max(300),
    effort: z.literal(TASK_EFFORT_VALUES),
  })).length(10),
});
const en = contentSchema.parse(english);
const msPath = join(import.meta.dir, "..", "..", "locales", "sample.ms.json");
const ms = existsSync(msPath) ? contentSchema.partial().parse(JSON.parse(readFileSync(msPath, "utf8"))) : {};
const DAY_MS = 24 * 60 * 60_000;

export function createSampleRoutes() {
  const routes = new Hono<AppEnv>();
  const limitSamples = rateLimit({ name: "sample-groups", limit: 10, windowMs: 60 * 60_000 });
  routes.post("/sample", limitSamples, async (c) => {
    const { deps: { db, now }, locale } = c.var;
    const time = now();
    const timestamp = time.toISOString();
    const dueDate = new Date(time.getTime() + 10 * DAY_MS).toISOString().slice(0, 10);
    const { title, brief, tasks } = locale === "ms" ? { ...en, ...ms } : en;
    const id = randomToken(16);
    const leaderMemberId = db.transaction(() => {
      db.query(
        `INSERT INTO groups (id, title, brief, due_date, is_sample, created_at, updated_at)
         VALUES ($id, $title, $brief, $dueDate, 1, $now, $now)`,
      ).run({ id, title, brief, dueDate, now: timestamp });
      const insertMember = db.query<{ id: number }, { id: string; name: string; role: string; now: string }>(
        `INSERT INTO members (group_id, sample_name, role, joined_at)
         VALUES ($id, $name, $role, $now) RETURNING id`,
      );
      const addMember = (name: string, role: "leader" | "member") => insertMember.get({ id, name, role, now: timestamp })!.id;
      const leader = addMember("You", "leader");
      const aisyah = addMember("Aisyah", "member");
      const weiJie = addMember("Wei Jie", "member");
      addMember("Priya", "member");
      // Localized Task lists preserve this order so the same work is already in progress.
      const progress = [
        { status: "done", holder: aisyah, doneAt: timestamp, evidence: "https://doi.org/10.1002/da.22466" },
        { status: "claimed", holder: aisyah, doneAt: null, evidence: null },
        { status: "claimed", holder: weiJie, doneAt: null, evidence: null },
      ];
      const insertTask = db.query(
        `INSERT INTO tasks (group_id, position, title, description, effort, status, holder_member_id,
                            evidence_url, done_at, created_at, updated_at)
         VALUES ($id, $position, $title, $description, $effort, $status, $holder, $evidence, $doneAt, $now, $now)`,
      );
      tasks.forEach((task, position) => insertTask.run({
        id, position, ...task, now: timestamp,
        ...(progress[position] ?? { status: "open", holder: null, evidence: null, doneAt: null }),
      }));
      logGroupEvent(db, id, leader, "group_created", timestamp);
      return leader;
    }).immediate();

    await startSampleSession(c, id, leaderMemberId, time);
    const path = `/g/${id}`;
    return wantsJson(c) ? c.json({ id }, 201, { Location: path }) : c.redirect(path, 303);
  });
  return routes;
}
