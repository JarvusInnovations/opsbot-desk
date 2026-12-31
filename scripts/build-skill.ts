import { join } from "node:path";
import { referenceTable } from "../skills/opsbot-desk/scripts/reference.mjs";

/*
 * Writes the command table in the skill's SKILL.md from the command's own reference.
 * With --check it changes nothing, and fails when the table is out of date.
 */

const path = join(import.meta.dir, "../skills/opsbot-desk/SKILL.md");
const MARKED =
  /(<!-- BEGIN GENERATED: command-reference -->\n)[\s\S]*?(<!-- END GENERATED: command-reference -->)/;

const now = await Bun.file(path).text();
if (!MARKED.test(now)) throw new Error("SKILL.md has lost its command-reference markers.");
const next = now.replace(MARKED, (_, begin, end) => `${begin}${referenceTable()}\n${end}`);
if (next === now) {
  console.log("SKILL.md is up to date.");
} else if (process.argv.includes("--check")) {
  console.error("SKILL.md is out of date. Run: bun run build:skill");
  process.exit(1);
} else {
  await Bun.write(path, next);
  console.log("SKILL.md updated.");
}
