import { constants, existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { sha256Of } from "./files.ts";
import { privateDir, privateFile } from "./private.ts";
import { DB_FILE, backupDatabase, inspectDatabase, isInUse, renewEpoch } from "./store/store.ts";

/*
 * Backup and restore of a whole Desk: the database through SQLite's online backup, then every
 * file of an attachment or a page the copy names. They never change once written, so copying them second is
 * safe while the server runs.
 */

const PREFIX = "desk-";
const MANIFEST = "manifest.json";
const NAME = /^desk-\d{8}T\d{9}Z$/;

export interface Manifest {
  made_at: string;
  threads: number;
  messages: number;
  /** Files on disk, those of pages included. */
  attachments: number;
  /** Missing in a backup from before there were pages. */
  pages?: number;
}

/** Makes one backup in its own directory under `into`, checks it, and returns where it is. */
export async function makeBackup(
  dataDir: string,
  into: string,
  now = new Date(),
): Promise<{ path: string; manifest: Manifest }> {
  const name = PREFIX + now.toISOString().replace(/[-:.]/g, "");
  const path = join(into, name);
  const partial = `${path}.partial`;
  await mkdir(join(partial, "attachments"), { recursive: true, mode: 0o700 });
  try {
    await backupDatabase(dataDir, join(partial, DB_FILE));
    const { blobs, threads, messages, pages } = inspectDatabase(join(partial, DB_FILE));
    for (const { blob } of blobs) {
      await copyFile(
        join(dataDir, "attachments", blob),
        join(partial, "attachments", blob),
        constants.COPYFILE_EXCL,
      );
      privateFile(join(partial, "attachments", blob));
    }
    const manifest = {
      made_at: now.toISOString(),
      threads,
      messages,
      attachments: blobs.length,
      pages,
    };
    await writeFile(privateFile(join(partial, MANIFEST)), `${JSON.stringify(manifest, null, 2)}\n`);
    const problems = await verifyBackup(partial);
    if (problems.length) throw new Error(`The backup did not check out: ${problems.join("; ")}`);
    await rename(partial, path);
    return { path, manifest };
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
}

/** What is wrong with a backup. Empty when it can be restored whole. */
export async function verifyBackup(path: string): Promise<string[]> {
  const problems: string[] = [];
  const database = join(path, DB_FILE);
  if (!existsSync(database)) return ["there is no database in it"];
  if (!existsSync(join(path, MANIFEST))) return ["there is no manifest in it"];
  const manifest = JSON.parse(await readFile(join(path, MANIFEST), "utf8")) as Manifest;
  const found = inspectDatabase(database);
  problems.push(...found.problems);
  if (found.messages !== manifest.messages || found.threads !== manifest.threads) {
    problems.push("the database does not hold what the manifest says");
  }
  if (found.pages !== (manifest.pages ?? 0)) problems.push("a page is missing");
  for (const { blob, sha256 } of found.blobs) {
    const file = join(path, "attachments", blob);
    if (!existsSync(file)) problems.push(`attachment ${blob} is missing`);
    else if ((await sha256Of(file)) !== sha256) problems.push(`attachment ${blob} is damaged`);
  }
  return problems;
}

/** Removes all but the newest `keep` backups. Touches nothing it did not name itself. */
export async function pruneBackups(into: string, keep: number): Promise<string[]> {
  const names = (await readdir(into)).filter((name) => NAME.test(name)).sort();
  const old = names.slice(0, Math.max(0, names.length - keep));
  for (const name of old) await rm(join(into, name), { recursive: true });
  return old;
}

/**
 * Puts a backup in place as a data directory. Refuses while a server is using it, and refuses a
 * directory that already holds a Desk unless told to set that one aside, which keeps it whole.
 */
export async function restoreBackup(
  path: string,
  dataDir: string,
  options: { setAside?: boolean; now?: Date } = {},
): Promise<{ setAside: string | null; manifest: Manifest }> {
  if (!existsSync(path) || !(await stat(path)).isDirectory()) {
    throw new Error(`${path} is not a backup directory.`);
  }
  const problems = await verifyBackup(path);
  if (problems.length) throw new Error(`${basename(path)} is not whole: ${problems.join("; ")}`);
  if (isInUse(dataDir))
    throw new Error("A Desk server is running on that directory. Stop it first.");

  let setAside: string | null = null;
  if (existsSync(join(dataDir, DB_FILE))) {
    if (!options.setAside) {
      throw new Error(
        `${dataDir} already holds a Desk. Add --set-aside to move it out of the way.`,
      );
    }
    const stamp = (options.now ?? new Date()).toISOString().replace(/[-:.]/g, "");
    setAside = `${dataDir}.before-${stamp}`;
    await rename(dataDir, setAside);
  }
  privateDir(dataDir);
  privateDir(join(dataDir, "attachments"));
  for (const name of await readdir(join(path, "attachments"))) {
    const file = join(dataDir, "attachments", name);
    await copyFile(join(path, "attachments", name), file);
    privateFile(file);
  }
  // Last, and under another name until it is whole, so a cut-off restore is never half a Desk.
  const database = join(dataDir, DB_FILE);
  await copyFile(join(path, DB_FILE), privateFile(`${database}.partial`));
  renewEpoch(`${database}.partial`);
  await rename(`${database}.partial`, database);
  const manifest = JSON.parse(await readFile(join(path, MANIFEST), "utf8")) as Manifest;
  return { setAside, manifest };
}
