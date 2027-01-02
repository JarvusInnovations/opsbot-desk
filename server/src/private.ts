import { chmodSync, closeSync, existsSync, mkdirSync, openSync, statSync } from "node:fs";

/*
 * What the Desk writes is for its own user only, whatever the umask it was started with.
 */

/** For the start of every program here: files it makes are private unless it says otherwise. */
export const keepPrivate = (): void => void process.umask(0o077);

/** Makes a directory private, or an existing one. Refuses one it cannot make private. */
export function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if ((statSync(path).mode & 0o077) === 0) return;
  try {
    chmodSync(path, 0o700);
  } catch (error) {
    throw new Error(
      `Other users of this host can open ${path}, and that could not be changed (${(error as NodeJS.ErrnoException).code}). Give the directory to the user the Desk runs as, or choose another.`,
    );
  }
}

/**
 * Makes a file private before anything is written to it, or an existing one. Returns its path. It
 * never opens a file that is there: closing one would drop the locks SQLite holds on it.
 */
export function privateFile(path: string): string {
  if (existsSync(path)) chmodSync(path, 0o600);
  else closeSync(openSync(path, "wx", 0o600));
  return path;
}
