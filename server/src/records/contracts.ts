import { parseToml } from "gitsheets";

/*
 * The record contracts of the Desk, a deployment's mapping of its own sheets to them, and the one check
 * of the two (specs/contracts.md). The server, `install` and `status` all say what this module says.
 *
 * What is checked here comes out of a repository that others write to, so nothing of it is trusted: a
 * definition that would lead out of its folder, or that has anything in it to run, does not fit.
 */

export const CONTRACTS = [
  "task",
  "stream",
  "project",
  "daily_list",
  "day_note",
  "event_pad",
] as const;
export type ContractName = (typeof CONTRACTS)[number];

/** What a field holds. */
type Kind = "text" | "number" | "list" | "table" | "flag";

interface Field {
  kind: Kind;
  /** The sheet has to have it. */
  required?: true;
  /** The Desk writes it for the person. It writes no other. */
  writes?: true;
}

interface Contract {
  /** In a sentence: the task contract. */
  called: string;
  /** What is not on the Desk without it. */
  without: string;
  fields: Record<string, Field>;
  /** The state field, and the words of the contract for it. */
  states?: { field: string; words: readonly string[] };
}

const text: Field = { kind: "text" };
const needed: Field = { kind: "text", required: true };

export const CONTRACT: Record<ContractName, Contract> = {
  task: {
    called: "task",
    without: "the list of tasks is not set up",
    fields: {
      id: needed,
      title: needed,
      state: { ...needed, writes: true },
      done_note: { ...needed, writes: true },
      done_on: { ...text, writes: true },
      due: text,
      page: text,
      rank: { kind: "number" },
      thread: { ...text, writes: true },
      project: text,
      stream: text,
    },
    states: { field: "state", words: ["open", "done"] },
  },
  stream: {
    called: "stream",
    without: "streams are not set up",
    fields: {
      id: { ...needed, writes: true },
      name: { ...needed, writes: true },
      chats: { kind: "list", required: true, writes: true },
      summary: text,
      summary_at: text,
    },
  },
  project: {
    called: "project",
    without: "projects are not set up",
    fields: {
      id: { ...needed, writes: true },
      name: { ...needed, writes: true },
      stream: { ...text, writes: true },
      done_when: { ...needed, writes: true },
      state: { ...needed, writes: true },
      evidence: { ...needed, writes: true },
      chats: { kind: "list", required: true, writes: true },
      external: text,
    },
    states: { field: "state", words: ["moving", "waiting", "finished"] },
  },
  daily_list: {
    called: "daily list",
    without: "the day has no order of the bot's",
    fields: {
      date: needed,
      items: { kind: "list", required: true },
      released_at: needed,
      put_down: { kind: "list", required: true, writes: true },
    },
  },
  day_note: {
    called: "day note",
    without: "there are no day notes",
    fields: {
      date: { ...needed, writes: true },
      lines: { kind: "number", required: true, writes: true },
      open_todos: { kind: "number", required: true, writes: true },
      body: { ...needed, writes: true },
    },
  },
  event_pad: {
    called: "event pad",
    without: "there are no notes for events",
    fields: {
      id: { ...needed, writes: true },
      calendar: { ...needed, writes: true },
      event: { ...needed, writes: true },
      first_start: { ...needed, writes: true },
      start: { ...needed, writes: true },
      title: { ...needed, writes: true },
      cancelled: { kind: "flag", writes: true },
      lines: { kind: "number", required: true, writes: true },
      open_todos: { kind: "number", required: true, writes: true },
      body: { ...needed, writes: true },
      annotations: { kind: "list", writes: true },
    },
  },
};

/** What one field of a record has to be, for the record to need the person. */
type Rule = { present: boolean } | { one_of: (string | number | boolean)[] };

/** A mapping that was read and checked. */
export interface Mapped {
  contract: ContractName;
  sheet: string;
  /** The sheet's field for each of the contract's that the sheet has. */
  fields: ReadonlyMap<string, string>;
  /** For each word of the contract's state, the sheet's. The first is the one the Desk writes. */
  states: ReadonlyMap<string, readonly string[]>;
  /** By the sheet's own fields. All have to hold. */
  needs: ReadonlyMap<string, Rule>;
  root: string;
  /** What the sheet's files end in. */
  extension: string;
}

export interface ContractCheck {
  contract: ContractName;
  sheet: string | null;
  state: "fits" | "not_mapped" | "wrong";
  /** One sentence for a person. */
  says: string;
}

export type Checked = ContractCheck & { mapped: Mapped | null };

const SHEET = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const FIELD = /^(?!__)[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

type Table = Record<string, unknown>;
const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
const own = (table: unknown, key: string): unknown =>
  isTable(table) && Object.hasOwn(table, key) ? table[key] : undefined;

/** What does not fit, in words that end a sentence. */
class Unfit extends Error {
  constructor(why: string) {
    // What is named in it can come from the repository.
    super(why.replaceAll(/\p{C}/gu, "?").slice(0, 300));
  }
}

const isScalar = (value: unknown): value is string | number | boolean =>
  ["string", "number", "boolean"].includes(typeof value);

const listed = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

// --------------------------------------------------------------------- a sheet's definition

/** A folder in the repository that is not git's, not the definitions', and not outside of it. */
export const isInside = (path: string): boolean =>
  path.length > 0 &&
  path
    .split("/")
    .every(
      (part) =>
        /^[^\\\p{Cc}]+$/u.test(part) &&
        ![".", ".."].includes(part) &&
        !/^\.(?:git|gitsheets)$/i.test(part),
    );

/** Fields in a path are names, or a day by one of gitsheets' own formats. Anything else is code. */
const HOLE = /^\s*[A-Za-z_][\w-]*\s*(?::\s*[YMDW/]+\s*|\/\*\*\s*)?$/;

function isPlainTemplate(template: string): boolean {
  const holes = [...template.matchAll(/\$\{\{(.*?)\}\}/gs)];
  const around = template.replaceAll(/\$\{\{.*?\}\}/gs, "x");
  return !around.includes("${") && isInside(around) && holes.every(([, hole]) => HOLE.test(hole!));
}

/** The keys of a definition that hold data. Any other could be a way to have something run. */
const DATA = new Set(["root", "path", "title", "format", "fields", "schema", "attachments"]);

/**
 * The `[gitsheet]` table of a definition that can be used. gitsheets runs expressions in paths, sorts,
 * checks and rollups in an engine of its own. None of that is run here, because the repository is not
 * the server's.
 */
export function readDefinition(toml: string): Table {
  let parsed: unknown;
  try {
    parsed = parseToml(toml);
  } catch {
    throw new Unfit("its definition is not TOML");
  }
  const sheet = own(parsed, "gitsheet");
  const [root, path] = [own(sheet, "root"), own(sheet, "path")];
  if (!isTable(sheet) || typeof path !== "string") throw new Unfit("its definition has no path");
  if (typeof root !== "string" || !isInside(root)) {
    throw new Unfit("its root is no folder inside the repository");
  }
  const title = own(sheet, "title");
  const templates = [path, ...(title === undefined ? [] : [String(title)])];
  const runs = [
    ...Object.keys(sheet).filter((key) => !DATA.has(key)),
    ...(templates.every(isPlainTemplate) ? [] : ["an expression in its path or title"]),
    ...Object.values(own(sheet, "fields") ?? {}).flatMap((field) =>
      typeof own(field, "sort") === "string" ? ["an expression that sorts"] : [],
    ),
  ];
  if (runs.length) {
    throw new Unfit(
      `its definition has ${listed([...new Set(runs)])}, which the Desk does not run or write`,
    );
  }
  return sheet;
}

/** The sheet another one is worked out from. A write to that one would write the other as well. */
function rollupOf(toml: string): unknown {
  try {
    return own(own(own(parseToml(toml), "gitsheet"), "rollup"), "from");
  } catch {
    return undefined;
  }
}

const TYPES: Record<Kind, string[]> = {
  text: ["string"],
  number: ["number", "integer"],
  list: ["array"],
  table: ["object"],
  flag: ["boolean"],
};

/** The values a field of the schema allows. Null: any. */
function allowed(property: unknown): unknown[] | null {
  const constant = own(property, "const");
  if (constant !== undefined) return [constant];
  const values = own(property, "enum");
  return Array.isArray(values) ? values : null;
}

// ------------------------------------------------------------------------------- the mapping

function readFields(contract: ContractName, given: unknown): Map<string, string | null> {
  const { fields } = CONTRACT[contract];
  if (given !== undefined && !isTable(given)) throw new Unfit("fields is no object");
  const names = new Map<string, string | null>();
  for (const [name, value] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(fields, name)) throw new Unfit(`there is no field ${name} in the contract`);
    if (value !== null && (typeof value !== "string" || !FIELD.test(value))) {
      throw new Unfit(`what ${name} is mapped to is no name of a field`);
    }
    names.set(name, value as string | null);
  }
  const all = new Map(
    Object.keys(fields).map((name) => [name, names.has(name) ? names.get(name)! : name]),
  );
  return all;
}

function readStates(contract: ContractName, given: unknown): Map<string, string[]> {
  const { states } = CONTRACT[contract];
  if (!states) {
    if (given !== undefined) throw new Unfit("this contract has no states");
    return new Map();
  }
  if (given !== undefined && !isTable(given)) throw new Unfit("states is no object");
  const unknown = Object.keys(given ?? {}).find((word) => !states.words.includes(word));
  if (unknown) throw new Unfit(`there is no state ${unknown} in the contract`);
  const words = new Map(
    states.words.map((word) => {
      const values = [own(given, word) ?? word].flat();
      if (!values.length || !values.every((value) => typeof value === "string" && value)) {
        throw new Unfit(`the state ${word} is mapped to no word`);
      }
      return [word, values as string[]];
    }),
  );
  const values = [...words.values()].flat();
  if (new Set(values).size < values.length) throw new Unfit("one word stands for two states");
  return words;
}

function readNeeds(contract: ContractName, given: unknown): Map<string, Rule> {
  if (given === undefined) return new Map();
  if (contract !== "task") throw new Unfit("only tasks have a rule for what needs the person");
  if (!isTable(given)) throw new Unfit("needs_person is no object");
  return new Map(
    Object.entries(given).map(([field, rule]): [string, Rule] => {
      if (!FIELD.test(field)) throw new Unfit("needs_person names something that is no field");
      const present = own(rule, "present");
      if (typeof present === "boolean") return [field, { present }];
      const values = [rule].flat();
      if (!values.length || !values.every(isScalar)) {
        throw new Unfit(`needs_person says nothing of ${field} that can be looked at`);
      }
      return [field, { one_of: values }];
    }),
  );
}

// --------------------------------------------------------------------------------- the check

function fit(contract: ContractName, sheet: string, given: Table, texts: Definitions): Mapped {
  const unknown = Object.keys(given).find(
    (key) => !["sheet", "fields", "states", "needs_person"].includes(key),
  );
  if (unknown) throw new Unfit(`its mapping has ${unknown}, which means nothing`);
  const { fields, states: stated } = CONTRACT[contract];
  const names = readFields(contract, own(given, "fields"));
  const states = readStates(contract, own(given, "states"));
  const needs = readNeeds(contract, own(given, "needs_person"));
  const toml = texts.get(sheet);
  if (toml === undefined) throw new Unfit(`there is no definition .gitsheets/${sheet}.toml`);
  const definition = readDefinition(toml);
  const rollup = [...texts].find(([, other]) => rollupOf(other) === sheet)?.[0];
  if (rollup) throw new Unfit(`the sheet ${rollup} is made from it, and the Desk writes only it`);

  const properties = own(own(definition, "schema"), "properties");
  const body = own(own(definition, "format"), "body");
  const has = (field: string) =>
    properties === undefined || field === body || own(properties, field) !== undefined;
  const missing: string[] = [];
  const mapped = new Map<string, string>();
  for (const [name, field] of names) {
    const { kind, required } = fields[name]!;
    if (field === null || !has(field)) {
      if (required) missing.push(field === null || field === name ? name : `${field} (${name})`);
      continue;
    }
    const type = own(own(properties, field), "type");
    if (type !== undefined && ![type].flat().some((one) => TYPES[kind].includes(one as string))) {
      throw new Unfit(`its field ${field} holds something else than ${name} does`);
    }
    mapped.set(name, field);
  }
  if (missing.length) throw new Unfit(`it has no ${listed(missing)}`);
  const taken = [...mapped.values()];
  const twice = taken.find((field, i) => taken.indexOf(field) !== i);
  if (twice) throw new Unfit(`two fields of the contract are mapped to ${twice}`);
  for (const field of needs.keys()) {
    if (!has(field)) throw new Unfit(`it has no ${field}, which needs_person names`);
  }
  if (stated) {
    const field = mapped.get(stated.field)!;
    const values = allowed(own(properties, field));
    const wrong = [...states.values()].flat().find((value) => values && !values.includes(value));
    if (wrong) throw new Unfit(`its ${field} cannot be ${wrong}`);
  }
  const format = own(own(definition, "format"), "type") ?? "toml";
  const extension = { toml: ".toml", markdown: ".md", mdx: ".mdx" }[String(format)];
  if (!extension) throw new Unfit("its format is not known");
  return {
    contract,
    sheet,
    fields: mapped,
    states,
    needs,
    root: String(definition.root),
    extension,
  };
}

/** The text of each definition in `.gitsheets`, by the name of its sheet. */
export type Definitions = ReadonlyMap<string, string>;

/** One contract against what a deployment says of it. */
function checkOne(contract: ContractName, given: unknown, texts: Definitions): Checked {
  const { called, without, fields } = CONTRACT[contract];
  if (given === undefined || given === null) {
    return {
      contract,
      sheet: null,
      state: "not_mapped",
      says: `The ${called} contract is not mapped, so ${without}.`,
      mapped: null,
    };
  }
  const named = own(given, "sheet");
  const sheet = typeof named === "string" && SHEET.test(named) ? named : null;
  try {
    if (!isTable(given) || sheet === null) throw new Unfit("the mapping names no sheet");
    const mapped = fit(contract, sheet, given, texts);
    const without = Object.keys(fields).filter((name) => !mapped.fields.has(name));
    return {
      contract,
      sheet,
      state: "fits",
      says: `The ${called} contract fits the sheet ${sheet}${without.length ? `, which has no ${listed(without)}` : ""}.`,
      mapped,
    };
  } catch (error) {
    if (!(error instanceof Unfit)) throw error;
    const where = sheet ? ` the sheet ${sheet}` : "";
    return {
      contract,
      sheet,
      state: "wrong",
      says: `The ${called} contract does not fit${where}: ${error.message}.`,
      mapped: null,
    };
  }
}

/** The contracts whose sheets are a deployment's own. The pads' are the server's. */
export const MAPPED_CONTRACTS = CONTRACTS.filter(
  (name) => name !== "day_note" && name !== "event_pad",
);

/** Every contract that a deployment maps, against its mapping and the definitions of its sheets. */
export function checkContracts(mapping: unknown, texts: Definitions): Checked[] {
  const known: string[] = [...MAPPED_CONTRACTS];
  const given = isTable(mapping) ? mapping : {};
  const checks = MAPPED_CONTRACTS.map((contract) =>
    checkOne(contract, own(given, contract), texts),
  );
  const twice = checks.filter(
    ({ sheet, state }, i) =>
      state === "fits" && checks.some((other, j) => j < i && other.sheet === sheet),
  );
  for (const check of twice) {
    check.state = "wrong";
    check.says = `The ${CONTRACT[check.contract].called} contract does not fit the sheet ${check.sheet}: another contract has it.`;
    check.mapped = null;
  }
  const stray = Object.keys(given).filter((name) => !known.includes(name));
  if ((mapping !== undefined && !isTable(mapping)) || stray.length) {
    const says = stray.length
      ? `There is no contract ${listed(stray.map((name) => name.slice(0, 40)))} to map.`
      : "The mapping of the contracts is no object.";
    checks.push({
      contract: "task",
      sheet: null,
      state: "wrong",
      says: says.replaceAll(/[^\p{L}\p{N} ._-]/gu, "?"),
      mapped: null,
    });
  }
  return checks;
}

/** One of the two sheets the server itself keeps, against its contract. */
export const checkOwn = (contract: "day_note" | "event_pad", sheet: string, toml: string) =>
  checkOne(contract, { sheet }, new Map([[sheet, toml]]));
