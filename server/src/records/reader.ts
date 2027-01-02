import { RECORD_PATH_KEY, type Repository, type Sheet, openRepo } from "gitsheets";
import { plainLineFrom } from "../plain.ts";
import { isSecureAddress } from "../routes/schemas.ts";
import { isDayOrTime } from "../time.ts";
import type { Clone } from "./clone.ts";
import {
  CONTRACT,
  type Checked,
  type ContractName,
  type Definitions,
  type Mapped,
  checkContracts,
} from "./contracts.ts";

/*
 * The reader: the records of a contract as they are committed, in the contract's own field names. What
 * is read is kept in memory for one commit, and nowhere else.
 */

/** The file of a deployment's settings. Its mapping is a part of them. */
const SETTINGS = "opsbot.json";
const LARGEST = 1024 * 1024;
/** From how many on they are read at once, which is much faster than one by one. */
const MANY = 25;

type Raw = Record<string, unknown>;

export type Value = string | number | boolean | unknown[] | Record<string, unknown>;

/** A record as its contract names it. */
export interface ContractRecord {
  id: string;
  /** Where it is in its sheet. */
  place: string;
  blob: string;
  fields: Readonly<Record<string, Value>>;
  /** Only of a task: whether the deployment's rule says that it needs the person. */
  needs: boolean;
}

export interface ContractSheet {
  mapped: Mapped;
  records: ReadonlyMap<string, ContractRecord>;
  /** How many records are not among them, because they do not fit the contract. */
  unfit: number;
}

/** Everything the Desk reads of one commit. */
export interface Snapshot {
  commit: string;
  checks: Checked[];
  sheets: ReadonlyMap<ContractName, ContractSheet>;
}

const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9._/@+=-]{0,199}$/;
const THREAD = /^(?:thread:)?([0-9a-f]{20})(?:#([0-9a-f]{20}))?$/;

/** The chat that a record names, and the message there. */
export function threadIn(value: unknown): { thread: string; message: string | null } | null {
  const [, thread, message] = THREAD.exec(typeof value === "string" ? value : "") ?? [];
  return thread ? { thread, message: message ?? null } : null;
}

/** A day is written as one, though TOML can have it as a time. */
function timeText(value: unknown): unknown {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return value;
  const text = value.toISOString();
  return text.endsWith("T00:00:00.000Z") ? text.slice(0, 10) : text;
}

const isAddress = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 2000 && isSecureAddress(value);

/** What a contract takes of a field. Undefined: it is not there, or is nothing it can take. */
function taken(contract: ContractName, name: string, given: unknown): Value | undefined {
  const value = timeText(given);
  if (value === undefined || value === null) return undefined;
  if (contract === "task") {
    if (name === "title") return plainLineFrom(String(value), 200) || undefined;
    if (name === "due") return isDayOrTime(String(value)) ? String(value) : undefined;
    if (name === "page") return isAddress(value) ? value : undefined;
  }
  const { kind } = CONTRACT[contract].fields[name]!;
  const fits = {
    text: typeof value === "string",
    number: typeof value === "number" && Number.isFinite(value),
    list: Array.isArray(value),
    table: typeof value === "object" && !Array.isArray(value),
    flag: typeof value === "boolean",
  }[kind];
  return fits ? (value as Value) : undefined;
}

/** The word of the contract for a state of the sheet. One that is mapped to none stays as it is. */
function stateWord({ states }: Mapped, value: string): string {
  return [...states].find(([, values]) => values.includes(value))?.[0] ?? `other: ${value}`;
}

function needsPerson({ needs }: Mapped, raw: Record<string, unknown>): boolean {
  return [...needs].every(([field, rule]) => {
    const value = Object.hasOwn(raw, field) ? raw[field] : undefined;
    if ("present" in rule) return (value !== undefined && value !== "") === rule.present;
    return [value].flat().some((one) => rule.one_of.includes(one as string));
  });
}

/** Opens a sheet at a commit. Only for one whose definition was checked. */
export const openAt = (repo: Repository, name: string, commit: string): Promise<Sheet> =>
  repo.openSheet(name, { ref: commit });

/** “a” and “a/b” for a/b/c. */
const foldersOf = (path: string): string[] =>
  path.split("/").flatMap((_, i, parts) => (i ? [parts.slice(0, i).join("/")] : []));

/** Every record of a sheet by its place. Null when one of them cannot be read, which gitsheets throws for. */
async function allOf(sheet: Sheet): Promise<Map<unknown, Raw> | null> {
  try {
    const all = (await sheet.queryAll({})) as (Raw & { [RECORD_PATH_KEY]?: string })[];
    return new Map(all.map((raw) => [raw[RECORD_PATH_KEY], raw]));
  } catch {
    return null;
  }
}

export class Reader {
  readonly #clone: Clone;
  #repo: Promise<Repository> | null = null;
  #last: Snapshot | null = null;

  constructor(clone: Clone) {
    this.#clone = clone;
  }

  /** gitsheets on the clone. The branch is named, so that no setting around the server names one. */
  repo(): Promise<Repository> {
    this.#repo ??= openRepo({
      gitDir: this.#clone.dir,
      branch: this.#clone.branch,
      submodule: null,
    }).catch((error: unknown) => {
      this.#repo = null;
      throw error;
    });
    return this.#repo;
  }

  async #text(repo: Repository, commit: string, path: string): Promise<string | null> {
    const blob = await repo.readBlob(commit, path).catch(() => null);
    return blob && blob.size <= LARGEST ? (await blob.read()).toString("utf8") : null;
  }

  async #definitions(repo: Repository, commit: string): Promise<Definitions> {
    const texts = new Map<string, string>();
    for (const { name, type } of (await repo.listTree(commit, ".gitsheets").catch(() => null)) ??
      []) {
      if (type !== "blob" || !name.endsWith(".toml")) continue;
      const text = await this.#text(repo, commit, `.gitsheets/${name}`);
      if (text !== null) texts.set(name.slice(0, -5), text);
    }
    return texts;
  }

  async #mapping(repo: Repository, commit: string): Promise<unknown> {
    const text = await this.#text(repo, commit, SETTINGS);
    try {
      return JSON.parse(text ?? "null")?.streams?.desk?.contracts;
    } catch {
      return "not JSON";
    }
  }

  async read(commit: string): Promise<Snapshot> {
    if (this.#last?.commit === commit) return this.#last;
    const repo = await this.repo();
    const checks = checkContracts(
      await this.#mapping(repo, commit),
      await this.#definitions(repo, commit),
    );
    const sheets = new Map<ContractName, ContractSheet>();
    for (const check of checks) {
      if (!check.mapped) continue;
      try {
        sheets.set(check.contract, await this.#sheet(repo, commit, check.mapped));
      } catch {
        // gitsheets does not take the definition, though nothing above found anything wrong with it.
        check.state = "wrong";
        check.mapped = null;
        check.says = `The ${CONTRACT[check.contract].called} contract does not fit the sheet ${check.sheet}: gitsheets does not open it.`;
      }
    }
    this.#last = { commit, checks, sheets };
    return this.#last;
  }

  async #sheet(repo: Repository, commit: string, mapped: Mapped): Promise<ContractSheet> {
    const sheet = await openAt(repo, mapped.sheet, commit);
    const before = this.#last?.sheets.get(mapped.contract);
    // The same record, as long as nothing says that it is read another way now.
    const isSame = before && sameMapping(before.mapped, mapped);
    const known = new Map(
      isSame ? [...before.records.values()].map((record) => [record.place, record]) : [],
    );
    const records = new Map<string, ContractRecord>();
    const inFolder = `${mapped.root}/`;
    let unfit = 0;
    const found = (await this.#clone.files(commit, mapped.root)).filter(({ path }) =>
      path.endsWith(mapped.extension),
    );
    // What is in the folder of a record is a file of that record's, and no record.
    const paths = new Set(found.map(({ path }) => path));
    const files = found.filter(
      ({ path }) => !foldersOf(path).some((of) => paths.has(of + mapped.extension)),
    );
    const raws = files.length - known.size >= MANY ? await allOf(sheet) : null;
    for (const { path, blob, mode } of files) {
      const place = path.slice(inFolder.length, -mapped.extension.length);
      const old = known.get(place);
      const record =
        old?.blob === blob
          ? old
          : // A link is a file with the place it leads to in it, and is no record.
            mode === "120000"
            ? null
            : await this.#record(sheet, mapped, place, blob, raws);
      if (record === undefined) continue;
      const other = record && records.get(record.id);
      if (!record || other) unfit += 1;
      // Of two with one id, the one that is open is meant.
      if (record && (!other || (record.fields.state === "open" && other.fields.state !== "open"))) {
        records.set(record.id, record);
      }
    }
    return { mapped, records, unfit };
  }

  /** Null: it does not fit. Undefined: it is not a record, but a file that belongs to one. */
  async #record(
    sheet: Sheet,
    mapped: Mapped,
    place: string,
    blob: string,
    raws: Map<unknown, Raw> | null,
  ): Promise<ContractRecord | null | undefined> {
    const { contract, fields: names } = mapped;
    try {
      const raw = raws ? raws.get(place) : ((await sheet.get(place)) as Raw | undefined);
      if (!raw) return undefined;
      const fields: Record<string, Value> = {};
      for (const [name, field] of names) {
        const value = taken(contract, name, Object.hasOwn(raw, field) ? raw[field] : undefined);
        if (value !== undefined) fields[name] = value;
      }
      if (typeof fields.state === "string") fields.state = stateWord(mapped, fields.state);
      const id = String(fields.id ?? fields.date ?? "");
      const isWhole =
        RECORD_ID.test(id) &&
        (contract !== "task" || (fields.title !== undefined && fields.state !== undefined));
      if (!isWhole || (await sheet.pathForRecord(raw)) !== place) return null;
      return { id, place, blob, fields, needs: needsPerson(mapped, raw) };
    } catch {
      return null;
    }
  }
}

const sameMapping = (a: Mapped, b: Mapped): boolean => {
  const told = ({ fields, states, needs, ...rest }: Mapped) =>
    JSON.stringify([rest, [...fields], [...states], [...needs]]);
  return told(a) === told(b);
};
