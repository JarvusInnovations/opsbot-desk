import type { FastifyBaseLogger } from "fastify";
import type { CheckResult } from "./api.ts";
import { makeBackup, pruneBackups } from "./backup.ts";
import type { BlobStore } from "./files.ts";
import type { Push } from "./push.ts";
import type { Store } from "./store/store.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A check older than this at start was missed while the server was down. */
const OVERDUE_MS = 25 * 60 * 60 * 1000;

export interface NightlyOptions {
  store: Store;
  blobs: BlobStore;
  push: Push;
  log: FastifyBaseLogger;
  /** Minutes after local midnight. */
  at: number;
  backupDir: string | null;
  backupKeep: number;
}

/** The next time the clock shows `minutes` after midnight, in the host's own time zone. */
export function nextRun(from: Date, minutes: number): Date {
  const next = new Date(from);
  next.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (next <= from) next.setDate(next.getDate() + 1);
  return next;
}

/** The night's work: tidy up, check the store, then back it up. Each result lands on the Desk. */
export async function runNightly(options: NightlyOptions): Promise<CheckResult[]> {
  const { store, blobs, push, log, backupDir, backupKeep } = options;
  const results: CheckResult[] = [];

  const problems: string[] = [];
  try {
    for (const blob of store.dropUnsentAttachments(new Date(Date.now() - DAY_MS))) {
      await blobs.remove(blob);
    }
    problems.push(...store.integrityProblems());
    const missing = store.blobs().filter(({ blob, size }) => !blobs.isWhole(blob, size)).length;
    if (missing) problems.push(`${missing} attachments are missing or cut short on disk`);
  } catch (error) {
    problems.push((error as Error).message);
  }
  results.push(
    store.recordCheck(
      "integrity",
      problems.length === 0,
      problems.length
        ? problems.slice(0, 5).join("; ")
        : "Every page, reference and file is whole.",
    ),
  );

  if (backupDir) {
    try {
      const { manifest } = await makeBackup(store.dataDir, backupDir);
      if (problems.length === 0) await pruneBackups(backupDir, backupKeep);
      results.push(
        store.recordCheck(
          "backup",
          true,
          `${manifest.messages} messages and ${manifest.attachments} attachments.`,
        ),
      );
    } catch (error) {
      results.push(store.recordCheck("backup", false, (error as Error).message));
    }
  }

  for (const result of results) {
    log[result.ok ? "info" : "error"]({ check: result.kind, ok: result.ok }, result.detail);
    if (!result.ok) {
      // Not waited for: a push service that is down is tried for over a minute.
      void push.notify({
        title: result.kind === "integrity" ? "The nightly check failed" : "The backup failed",
        body: result.detail,
        path: "/chat",
        tag: `check-${result.kind}`,
      });
    }
  }
  return results;
}

/** Runs the night's work at its time every night, and soon after a start that missed it. */
export function scheduleNightly(options: NightlyOptions): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const run = () => {
    runNightly(options)
      .catch((error: unknown) => options.log.error(error, "the nightly work did not run"))
      .finally(plan);
  };
  const plan = () => {
    timer = setTimeout(run, nextRun(new Date(), options.at).getTime() - Date.now());
  };
  const last = options.store.checks().find((check) => check.kind === "integrity");
  const overdue = !last || Date.now() - new Date(last.at).getTime() > OVERDUE_MS;
  if (overdue) timer = setTimeout(run, 10_000);
  else plan();
  return () => clearTimeout(timer);
}
