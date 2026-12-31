import type { FastifyBaseLogger } from "fastify";
import type { CheckResult } from "./api.ts";
import { makeBackup, pruneBackups } from "./backup.ts";
import type { Checks } from "./checks.ts";
import type { BlobStore } from "./files.ts";
import type { Push } from "./push.ts";
import type { Store } from "./store/store.ts";
import { trimWakeFile } from "./wake.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NightlyOptions {
  store: Store;
  blobs: BlobStore;
  checks: Checks;
  push: Push;
  log: FastifyBaseLogger;
  /** Minutes after local midnight. */
  at: number;
  backupDir: string | null;
  backupKeep: number;
  wakeFile: string | null;
}

/** The next time the clock shows `minutes` after midnight, in the host's own time zone. */
export function nextRun(from: Date, minutes: number): Date {
  const next = new Date(from);
  next.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (next <= from) next.setDate(next.getDate() + 1);
  return next;
}

/** Whether the last night's work is not on record: the server was down, or could not record it. */
export function missedNight(last: CheckResult | undefined, now: Date, minutes: number): boolean {
  if (!last?.recorded) return true;
  const due = nextRun(now, minutes);
  due.setDate(due.getDate() - 1);
  // A timer may fire a moment early.
  return new Date(last.at).getTime() < due.getTime() - 60_000;
}

/** What is wrong with the store, each part looked at whatever became of the one before. */
async function problemsWith({ store, blobs }: NightlyOptions): Promise<string[]> {
  const problems: string[] = [];
  const look = async (work: () => Promise<void> | void) => {
    try {
      await work();
    } catch (error) {
      problems.push((error as Error).message);
    }
  };
  await look(async () => {
    for (const blob of store.dropUnsentAttachments(new Date(Date.now() - DAY_MS))) {
      await blobs.remove(blob);
    }
  });
  await look(() => void problems.push(...store.integrityProblems()));
  await look(() => {
    const missing = store.blobs().filter(({ blob, size }) => !blobs.isWhole(blob, size)).length;
    if (missing) problems.push(`${missing} attachments are missing or cut short on disk`);
  });
  return [...new Set(problems)];
}

/**
 * The night's work: tidy up, check the store, then back it up. Each result lands on the Desk, and
 * a failure is pushed even when the store can no longer record it.
 */
export async function runNightly(options: NightlyOptions): Promise<CheckResult[]> {
  const { store, checks, push, log, backupDir, backupKeep, wakeFile } = options;
  if (wakeFile) await trimWakeFile(wakeFile).catch((error: unknown) => log.warn(error));

  const problems = await problemsWith(options);
  const results = [
    checks.record(
      "integrity",
      problems.length === 0,
      problems.length
        ? `${problems.slice(0, 5).join("; ")}.`
        : "Every page, reference and file is whole.",
    ),
  ];
  if (backupDir) {
    try {
      const { manifest } = await makeBackup(store.dataDir, backupDir);
      if (problems.length === 0) await pruneBackups(backupDir, backupKeep);
      const made = `${manifest.messages} messages and ${manifest.attachments} attachments.`;
      results.push(checks.record("backup", true, made));
    } catch (error) {
      results.push(checks.record("backup", false, `${(error as Error).message}.`));
    }
  }

  for (const { kind, ok, detail } of results) {
    log[ok ? "info" : "error"]({ check: kind, ok }, detail);
    if (!ok) {
      // Not waited for: a push service that is down is tried for over a minute.
      void push.notify({
        title: kind === "integrity" ? "The nightly check failed" : "The backup failed",
        body: detail,
        path: "/chat",
        tag: `check-${kind}`,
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
  const last = options.checks.latest().find((check) => check.kind === "integrity");
  if (missedNight(last, new Date(), options.at)) timer = setTimeout(run, 10_000);
  else plan();
  return () => clearTimeout(timer);
}
