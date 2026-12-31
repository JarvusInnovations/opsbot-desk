import { parseArgs } from "node:util";
import { makeBackup, pruneBackups, verifyBackup } from "../backup.ts";
import { keepPrivate } from "../private.ts";

const USAGE = `usage: bun run backup --from <data dir> --to <backups dir> [--keep <n>]
       bun run backup --verify <backup dir>

Makes a backup of a Desk, running or not, in its own directory under --to, and checks it.
--keep removes all but the newest n backups in --to.`;

keepPrivate();
try {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      to: { type: "string" },
      keep: { type: "string" },
      verify: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(USAGE);
  } else if (values.verify) {
    const problems = await verifyBackup(values.verify);
    if (problems.length) throw new Error(problems.join("; "));
    console.log("This backup is whole.");
  } else {
    if (!values.from || !values.to) throw new Error(`--from and --to are needed.\n${USAGE}`);
    if (values.keep !== undefined && !/^[1-9]\d*$/.test(values.keep)) {
      throw new Error("--keep must be 1 or more.");
    }
    const { path, manifest } = await makeBackup(values.from, values.to);
    const old = values.keep ? await pruneBackups(values.to, Number(values.keep)) : [];
    console.log(
      `${path}: ${manifest.threads} threads, ${manifest.messages} messages, ${manifest.attachments} attachments.` +
        (old.length ? ` Removed ${old.length} old.` : ""),
    );
  }
} catch (error) {
  console.error(`error: ${(error as Error).message}`);
  process.exit(1);
}
