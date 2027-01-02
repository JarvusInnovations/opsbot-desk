import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHEETS } from "../src/pads.ts";
import {
  CONTRACT,
  CONTRACTS,
  type ContractName,
  checkContracts,
  checkOwn,
} from "../src/records/contracts.ts";
import { sheetText } from "./bot-repository.ts";

/* A deployment's mapping against the contracts, with nothing but the texts of the definitions. */

const OURS = { task: "tasks", stream: "streams", project: "projects", daily_list: "daily-lists" };
const texts = (more: Record<string, string> = {}) =>
  new Map(Object.entries({ tasks: sheetText("tasks"), ...more }));
const check = (task: unknown, definition = sheetText("tasks"), more: Record<string, string> = {}) =>
  checkContracts({ task }, texts({ tasks: definition, ...more })).find(
    ({ contract }) => contract === "task",
  )!;
const TASKS = { sheet: "tasks" };
const SCHEMA = (fields: string, rest = "") =>
  `[gitsheet]\nroot = 'todo'\npath = '\${{ id }}'\n${rest}\n[gitsheet.schema]\ntype = 'object'\nrequired = ['id']\n${fields
    .split(" ")
    .map((field) => `[gitsheet.schema.properties.${field}]\ntype = 'string'`)
    .join("\n")}\n`;

describe("the sheets the skill brings", () => {
  test.each(Object.entries(OURS))(
    "for %s fits its contract, with no mapping but its name",
    (contract, sheet) => {
      const [found] = checkContracts(
        { [contract]: { sheet } },
        new Map([[sheet, sheetText(sheet)]]),
      ).filter((one) => one.contract === contract);
      expect(found).toMatchObject({ state: "fits", sheet });
      expect(found?.says).toBe(
        `The ${CONTRACT[contract as ContractName].called} contract fits the sheet ${sheet}.`,
      );
    },
  );

  test("for pads are the server's own, and fit theirs", () => {
    for (const [sheet, text] of Object.entries(SHEETS)) expect(sheetText(sheet)).toBe(text);
    expect(checkOwn("day_note", "pad-days", sheetText("pad-days")).state).toBe("fits");
    expect(checkOwn("event_pad", "pad-events", sheetText("pad-events"))).toMatchObject({
      state: "fits",
      says: "The event pad contract fits the sheet pad-events, which has no annotations.",
    });
  });

  test("are in the reference with every field", () => {
    const text = readFileSync(
      join(import.meta.dir, "../../skills/opsbot-desk/references/contracts.md"),
      "utf8",
    );
    for (const contract of CONTRACTS) {
      expect(text).toContain(`\`${contract}\``);
      for (const field of Object.keys(CONTRACT[contract].fields))
        expect(text).toContain(`\`${field}\``);
    }
  });
});

describe("a mapping", () => {
  test("that is not there says so for each contract, and is no fault", () => {
    const all = checkContracts(undefined, texts());
    expect(all.map(({ state }) => state)).toEqual(Array(4).fill("not_mapped"));
    expect(all[0]?.says).toBe(
      "The task contract is not mapped, so the list of tasks is not set up.",
    );
  });

  test("takes names, states and a rule of the deployment's own", () => {
    const definition = SCHEMA("id title status note owner", "");
    const found = check(
      {
        sheet: "tasks",
        fields: { state: "status", done_note: "note" },
        states: { open: ["open", "waiting"], done: "closed" },
        needs_person: { owner: ["sam", "both"], note: { present: false } },
      },
      definition,
    );
    expect(found.says).toBe(
      "The task contract fits the sheet tasks, which has no done_on, due, page, rank, thread, project and stream.",
    );
    expect(Object.fromEntries(found.mapped?.fields ?? [])).toEqual({
      id: "id",
      title: "title",
      state: "status",
      done_note: "note",
    });
    expect(found.mapped?.states.get("done")).toEqual(["closed"]);
  });

  test("names what is missing, in one sentence", () => {
    expect(check(TASKS, SCHEMA("id title state"))).toMatchObject({
      state: "wrong",
      mapped: null,
      says: "The task contract does not fit the sheet tasks: it has no done_note.",
    });
    expect(
      check({ ...TASKS, fields: { state: "status", done_note: "words" } }, SCHEMA("id title")).says,
    ).toEndWith("it has no status (state) and words (done_note).");
  });

  test.each([
    ["no object", "x", "names no sheet"],
    ["no sheet", {}, "names no sheet"],
    ["a path for a sheet", { sheet: "../tasks" }, "names no sheet"],
    ["a sheet that is not there", { sheet: "other" }, "no definition .gitsheets/other.toml"],
    ["a field of no contract", { ...TASKS, fields: { colour: "x" } }, "no field colour"],
    ["a field that is no name", { ...TASKS, fields: { title: "a.b" } }, "no name of a field"],
    [
      "a field that is part of every object",
      { ...TASKS, fields: { title: "__proto__" } },
      "no name of a field",
    ],
    ["a needed field that is none", { ...TASKS, fields: { title: null } }, "it has no title"],
    ["two fields to one", { ...TASKS, fields: { page: "title" } }, "two fields of the contract"],
    ["a state of no contract", { ...TASKS, states: { gone: "x" } }, "no state gone"],
    ["a word for two states", { ...TASKS, states: { open: "done" } }, "one word stands for two"],
    [
      "a word the sheet refuses",
      { ...TASKS, states: { done: "closed" } },
      "its state cannot be closed",
    ],
    [
      "another kind of field",
      { ...TASKS, fields: { rank: "page" } },
      "its field page holds something else",
    ],
    ["a rule over no field", { ...TASKS, needs_person: { nobody: 1 } }, "it has no nobody"],
    [
      "a rule that says nothing",
      { ...TASKS, needs_person: { title: {} } },
      "needs_person says nothing",
    ],
    ["a word that means nothing", { ...TASKS, filter: "x" }, "its mapping has filter"],
  ])("with %s does not fit", (_name, mapping, why) => {
    const found = check(mapping);
    expect(found.state).toBe("wrong");
    expect(found.says).toContain(why);
    expect(found.mapped).toBeNull();
  });

  test("with a contract nobody knows, or one sheet for two, is said", () => {
    const both = { task: TASKS, tasc: TASKS, stream: TASKS };
    const found = checkContracts(both, texts());
    expect(found.find(({ says }) => says.includes("tasc"))?.state).toBe("wrong");
    const streams =
      sheetText("tasks") +
      sheetText("streams").replace(/[\s\S]*?(?=\[gitsheet.schema.properties.name\])/, "");
    const twice = checkContracts({ task: TASKS, stream: TASKS }, texts({ tasks: streams }));
    expect(twice.filter(({ state }) => state === "wrong")[0]?.says).toContain(
      "another contract has it",
    );
  });
});

describe("a definition out of the repository", () => {
  const PLAIN = SCHEMA("id title state done_note");
  test("fits when it is plain data", () => {
    expect(check(TASKS, PLAIN).state).toBe("fits");
    const day = PLAIN.replace("'${{ id }}'", "'${{ due: YYYY/MM }}/${{ id }}'");
    expect(check(TASKS, day).state).toBe("fits");
    const sorted = `${PLAIN}\n[gitsheet.fields.tags]\nsort = true\n`;
    expect(check(TASKS, sorted).state).toBe("fits");
  });

  test.each([
    ["an expression in its path", PLAIN.replace("${{ id }}", "${{ id.toLowerCase() }}")],
    ["a call in its path", PLAIN.replace("${{ id }}", "${{ (() => { for (;;); })() }}")],
    ["another way to write one", PLAIN.replace("${{ id }}", "${id}")],
    ["a sort that is code", `${PLAIN}\n[gitsheet.fields.tags]\nsort = 'return 1'\n`],
    ["checks", `${PLAIN}\n[[gitsheet.checks]]\nname = 'x'\nexpr = 'true'\n`],
    [
      "a contract with checks",
      PLAIN.replace("[gitsheet.schema]", "implements = ['x']\n[gitsheet.schema]"),
    ],
    ["a rollup", `${PLAIN}\n[gitsheet.rollup]\nfrom = 'other'\n`],
    ["an expression in its title", PLAIN.replace("path =", "title = '${{ id + 1 }}'\npath =")],
  ])("with %s is not used", (_name, definition) => {
    expect(check(TASKS, definition)).toMatchObject({ state: "wrong", mapped: null });
  });

  test.each([
    "..",
    "../other",
    "a/../../b",
    "/etc",
    ".git",
    ".git/hooks",
    "a/.GIT/x",
    ".gitsheets",
    "",
    ".",
    "a//b",
    "a\\\\b",
  ])("whose root is %j is not used", (root) => {
    const found = check(TASKS, PLAIN.replace("'todo'", `"${root}"`));
    expect(found.says).toContain("its root is no folder inside the repository");
  });

  test.each(["../${{ id }}", "${{ id }}/../../x", "/${{ id }}", ".git/${{ id }}"])(
    "whose path is %j is not used",
    (path) =>
      expect(
        check(
          TASKS,
          PLAIN.replace("${{ id }}", () => path),
        ).state,
      ).toBe("wrong"),
  );

  test("is not used when another sheet is made from it, or when it is no TOML", () => {
    const rollup = "[gitsheet]\nroot = 'r'\npath = 'all'\n[gitsheet.rollup]\nfrom = 'tasks'\n";
    expect(check(TASKS, PLAIN, { totals: rollup }).says).toContain(
      "the sheet totals is made from it",
    );
    expect(check(TASKS, "[gitsheet").says).toContain("its definition is not TOML");
  });
});
