import { resolveConfig } from "./config.ts";
import { scheduleNightly } from "./nightly.ts";
import { keepPrivate, privateDir } from "./private.ts";
import { buildServer } from "./server.ts";
import { trimWakeFile } from "./wake.ts";

async function main(): Promise<void> {
  keepPrivate();
  const config = resolveConfig(process.env);
  if (config.backupDir) privateDir(config.backupDir);
  if (config.wakeFile) await trimWakeFile(config.wakeFile);
  const app = await buildServer(config, { pretty: process.stdout.isTTY });
  const { store, blobs, checks, push, log } = app;

  const cancelNightly = scheduleNightly({
    store,
    blobs,
    checks,
    push,
    log,
    at: config.nightlyAt,
    backupDir: config.backupDir,
    backupKeep: config.backupKeep,
    wakeFile: config.wakeFile,
  });
  const stop = (signal: string) => {
    log.info(`${signal}: closing`);
    cancelNightly();
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        log.error(error);
        process.exit(1);
      },
    );
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);

  await app.listen({ host: config.host, port: config.port });
  if (config.auth.kind === "dev") {
    log.warn(
      "*** DEVELOPMENT MODE: sign-in is OFF. Every request from this machine is let in. ***",
    );
  }
  if (!config.wakeFile) {
    log.warn("DESK_WAKE_FILE is not set. The loop finds messages only at its next check.");
  }
  if (!config.backupDir) {
    log.warn("DESK_BACKUP_DIR is not set. No nightly backup of the conversation is made.");
  }
}

try {
  await main();
} catch (error) {
  console.error(`The Desk did not start: ${(error as Error).message}`);
  process.exit(1);
}
