import { createAiClient } from "./ai/index.ts";
import { createApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { openDatabase } from "./db/index.ts";
import { startRetentionSchedule } from "./retention.ts";
import type { Deps } from "./types.ts";

function main(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Configuration error: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  const db = openDatabase(config.databaseUrl);
  const ai = createAiClient(process.env);
  const deps: Deps = {
    config,
    db,
    ai,
    now: () => new Date(),
  };

  startRetentionSchedule(db, deps.now);
  const app = createApp(deps);
  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: app.fetch,
  });

  console.log(`Listening on http://${server.hostname}:${server.port} (${config.nodeEnv})`);
}

if (import.meta.main) {
  main();
}
