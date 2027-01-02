import { GitsheetsError, RECORD_PATH_KEY, type Sheet, ValidationError } from "gitsheets";
import { plainLineFrom } from "../plain.ts";
import { type Author, DESK } from "../structure.ts";
import type { Clone } from "./clone.ts";
import { CONTRACT, type ContractName, type Mapped } from "./contracts.ts";
import type { Reader, Snapshot, Value } from "./reader.ts";

/*
 * The writer: one act of the person's on one record, as one commit with the person as its author. It
 * writes the fields that the contract lets the Desk write, and every other field is as it was.
 */

/** Fields of the contract, and what each is to be. Null takes a field away. */
export type Sets = Readonly<Record<string, Value | null>>;

/** An act, as the store keeps it until the bot's remote has it. */
export interface ToWrite {
  id: string;
  author: Author;
  contract: ContractName;
  record: string;
  /** What the person did, for the commit: `done`. */
  did: string;
  sets: Sets;
  /** What those fields were before the person's act. Null: it was never written yet. */
  before: Sets | null;
  /** The commit it was last written as. */
  commit: string | null;
}

/** A field the bot had changed as well, and what became of it. */
export interface Overruled {
  field: string;
  bot: Value | null;
  stands: Value | null;
}

export interface Written {
  /** Null: the record was so already, and there is nothing to commit. */
  commit: string | null;
  before: Sets;
  title: string;
  /** What the bot had written in the same fields meanwhile. */
  overruled: Overruled[];
  /** The bot had taken the record away. It is there again. */
  restored: boolean;
}

/** The record cannot be written, whatever is tried. In words for the person. */
export class Unwritable extends Error {}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The values in a TOML text that are no words: numbers, times and the like, in any order. What is in
 * quotes and in comments is left out.
 */
function bareValues(toml: string): string {
  const bare = toml.replaceAll(
    /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#[^\n]*/g,
    " ",
  );
  return [
    ...bare.matchAll(/(?<![\w-])[+-]?(?:\d[\w.:+-]*(?: \d\d:[\d.:+-]+Z?)?|inf|nan)(?![\w-])/g),
  ]
    .map(([value]) => value)
    .toSorted()
    .join("\n");
}

const head = (text: string) => /^\+\+\+\n([\s\S]*?)\n?\+\+\+(?:\n|$)/.exec(text)?.[1] ?? "";

/**
 * Whether gitsheets writes a record back with every value as it was. It reads a plain day as a time and
 * `1.0` as `1`, and would write them so. Such a record is not written at all.
 */
async function keepsValues(sheet: Sheet, mapped: Mapped, raw: object, now: string) {
  const { changed, nextText } = await sheet.willChange(raw as Record<string, unknown>);
  if (!changed) return true;
  const part = mapped.extension === ".toml" ? (text: string) => text : head;
  return bareValues(part(now)) === bareValues(part(nextText));
}

/** The sheet's own fields for what is set, with its own words for a state. */
function inSheet(mapped: Mapped, sets: Sets): Record<string, unknown> {
  const { called, fields, states } = CONTRACT[mapped.contract];
  return Object.fromEntries(
    Object.entries(sets).flatMap(([name, value]) => {
      if (!fields[name]?.writes) {
        throw new Error(`The Desk does not write ${name} of the ${called} contract.`);
      }
      const field = mapped.fields.get(name);
      // One that the sheet does not have is not written, and was never promised.
      if (!field) return [];
      return [[field, name === states?.field ? mapped.states.get(String(value))?.[0] : value]];
    }),
  );
}

function why(error: unknown): string {
  if (error instanceof ValidationError) {
    const said = error.issues.map(({ path, message }) =>
      [path.join("."), message].filter(Boolean).join(": "),
    );
    return `The bot's own rules for this record do not take that: ${plainLineFrom(said.join("; "), 300)}.`;
  }
  return "The record cannot be written as it is.";
}

export class Writer {
  readonly #clone: Clone;
  readonly #reader: Reader;

  constructor(clone: Clone, reader: Reader) {
    this.#clone = clone;
    this.#reader = reader;
  }

  /** Writes an act on top of what a snapshot has, which is the latest commit of the branch. */
  async write(act: ToWrite, at: Snapshot): Promise<Written> {
    const sheet = at.sheets.get(act.contract);
    if (!sheet) {
      const says = at.checks.find(({ contract }) => contract === act.contract)?.says;
      throw new Unwritable(says ?? "There is no sheet for this.");
    }
    const { mapped } = sheet;
    const now = sheet.records.get(act.record);
    const lost = !now && act.commit ? await this.#lost(act, act.commit) : undefined;
    const from = now ?? lost;
    if (!from) throw new Unwritable("This record is not there any more.");

    const known = Object.keys(act.sets).filter((name) => mapped.fields.has(name));
    const valueOf = (name: string): Value | null => now?.fields[name] ?? null;
    const before = act.before ?? Object.fromEntries(known.map((name) => [name, valueOf(name)]));
    const overruled = act.before
      ? known
          .map((name) => ({ field: name, bot: valueOf(name), stands: act.sets[name] ?? null }))
          .filter(
            ({ field, bot, stands }) =>
              now && !isSame(bot, before[field] ?? null) && !isSame(bot, stands),
          )
      : [];
    const title = plainLineFrom(String(from.fields.title ?? from.fields.name ?? from.id), 100);
    const done = { before, title, overruled, restored: !now };
    if (now && known.every((name) => isSame(valueOf(name), act.sets[name] ?? null))) {
      return { ...done, commit: null };
    }
    const commit = await this.#commit(act, mapped, from.place, title, at.commit, lost?.raw);
    return { ...done, commit };
  }

  /** The record as the person's own commit has it, when the bot has taken it away since. */
  async #lost(act: ToWrite, commit: string) {
    try {
      const { sheets } = await this.#reader.read(commit);
      const found = sheets.get(act.contract);
      const record = found?.records.get(act.record);
      if (!found || !record) return undefined;
      const sheet = await (
        await this.#reader.repo()
      ).openSheet(found.mapped.sheet, { ref: commit });
      const raw = await sheet.get(record.place);
      return raw && { ...record, raw };
    } catch {
      return undefined;
    }
  }

  async #commit(
    act: ToWrite,
    mapped: Mapped,
    place: string,
    title: string,
    parent: string,
    lost?: Record<string, unknown>,
  ): Promise<string> {
    const { clone: git, reader } = { clone: this.#clone, reader: this.#reader };
    const repo = await reader.repo();
    const fileOf = (path: string) => `${mapped.root}/${path}${mapped.extension}`;
    const changes = inSheet(mapped, act.sets);
    let next = place;
    try {
      const { commitHash } = await repo.transact(
        {
          message: `desk: ${act.did} in ${mapped.sheet}: ${title}`,
          author: act.author,
          committer: DESK,
          trailers: { "Desk-Act": act.id, "Desk-Record": `${mapped.sheet}:${act.record}` },
        },
        async (tx) => {
          const sheet = tx.sheet(mapped.sheet);
          const raw = lost ?? ((await sheet.get(place)) as Record<string, unknown> | undefined);
          if (!raw) throw new Unwritable("This record is not there any more.");
          if (!lost) {
            const text = await (await repo.readBlob(parent, fileOf(place))).read();
            if (!(await keepsValues(sheet, mapped, raw, text.toString("utf8")))) {
              throw new Unwritable(
                `This record has a day or a number in it that would be written another way, so it was left as it is. The bot can put that right with: git sheet normalize ${mapped.sheet}`,
              );
            }
          }
          const changed: Record<PropertyKey, unknown> = { ...raw };
          if (lost) delete changed[RECORD_PATH_KEY];
          for (const [field, value] of Object.entries(changes)) {
            if (value === null || value === undefined) delete changed[field];
            else changed[field] = value;
          }
          next = await sheet.pathForRecord(changed as Record<string, unknown>);
          if ((lost || next !== place) && (await sheet.get(next))) {
            throw new Unwritable("There is another record in the place this one would go to.");
          }
          await sheet.upsert(changed as Record<string, unknown>, { allowMissingBody: true });
        },
      );
      if (!commitHash) throw new Unwritable("Nothing of this record changed.");
      // Whatever a definition says, a commit of the Desk's changes one record and its own files.
      const mine = [place, next].flatMap((path) => [fileOf(path), `${mapped.root}/${path}/`]);
      const others = (await git.changed(commitHash)).filter(
        (path) => !mine.some((own) => path === own || (own.endsWith("/") && path.startsWith(own))),
      );
      if (others.length) throw new Unwritable("Writing this record would change others as well.");
      return commitHash;
    } catch (error) {
      await git.move(git.branch, parent);
      if (error instanceof Unwritable) throw error;
      if (error instanceof GitsheetsError) throw new Unwritable(why(error), { cause: error });
      throw error;
    }
  }
}
