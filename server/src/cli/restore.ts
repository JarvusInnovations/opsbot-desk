import { parseArgs } from "node:util";
import { restoreBackup } from "../backup.ts";
import { keepPrivate } from "../private.ts";

const USAGE = `usage: bun run restore --from <backup dir> --to <data dir> [--set-aside]

Checks a backup and puts it in place as a data directory. Stop the server first.
--set-aside moves a Desk already in --to to a directory beside it. Nothing is deleted.`;

keepPrivate();
try {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      to: { type: "string" },
      "set-aside": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(USAGE);
  } else {
    if (!values.from || !values.to) throw new Error(`--from and --to are needed.\n${USAGE}`);
    const { setAside, manifest } = await restoreBackup(values.from, values.to, {
      setAside: values["set-aside"] ?? false,
    });
    console.log(
      `Restored ${manifest.threads} threads, ${manifest.messages} messages and ${manifest.attachments} attachments, as they were at ${manifest.made_at}.`,
    );
    if (setAside) console.log(`The Desk that was there is in ${setAside}.`);
  }
} catch (error) {
  console.error(`error: ${(error as Error).message}`);
  process.exit(1);
}
