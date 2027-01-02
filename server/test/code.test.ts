import { describe, expect, test } from "bun:test";
import { PAIRED } from "../src/plain.ts";
import { TestDesk } from "./helpers.ts";

/* Code in backticks in what the bot writes for a card: each has to have its pair. */

const REFUSED = "must have a pair for each backtick, with code between the two in one line";

describe("backticks", () => {
  const isPaired = (text: string) => new RegExp(PAIRED, "u").test(text);
  test("come in pairs, with something between them in one line", () => {
    for (const text of ["", "None", "`a`", "Run `a b`, `c`\nand `d`", "`a``b`"]) {
      expect([text, isPaired(text)]).toEqual([text, true]);
    }
    for (const text of ["`", "`a", "`a` `", "``", "`a\nb`", "```a```"]) {
      expect([text, isPaired(text)]).toEqual([text, false]);
    }
  });
  test("are looked at in no more time for a long text", () => {
    const from = performance.now();
    expect(isPaired(`${"`a".repeat(50_000)} \n\``)).toBe(false);
    expect(performance.now() - from).toBeLessThan(500);
  });
});

describe("a card of the bot's", () => {
  const DONE = { kind: "done", summary: "All of it" };
  const DECISIONS = {
    kind: "decisions",
    title: "The map",
    why: "It is drawn.",
    items: [{ statement: "One" }, { statement: "Two" }],
  };
  const ASK = { kind: "ask", text: "Which?", why: "It is Monday." };
  const STEP = { kind: "step", title: "Call", why: "No mail." };
  test.each<[string, object]>([
    ["text", { ...ASK, text: "Run `a?" }],
    ["why", { ...ASK, why: "Run `a" }],
    ["options/0/label", { ...ASK, options: [{ label: "`a" }, { label: "b" }] }],
    ["options/1/leads", { ...ASK, options: [{ label: "a" }, { label: "b", leads: "`c" }] }],
    ["title", { ...DECISIONS, title: "`a" }],
    ["items/1/statement", { ...DECISIONS, items: [{ statement: "a" }, { statement: "`b" }] }],
    ["title", { ...STEP, title: "`a" }],
    ["what", { kind: "owed", what: "`a" }],
    ["summary", { ...DONE, summary: "`a" }],
    ["did/0", { ...DONE, did: ["`a"] }],
  ])("is refused with one alone in its %s, and the reason", async (field, card) => {
    const desk = await TestDesk.start();
    const said = await desk.say("Hello");
    const refused = await desk.post(said, { text: "Look:", cards: [card] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toContain(`${field} ${REFUSED}`);
    const paired = JSON.parse(JSON.stringify(card).replace(/`\w/u, "$&`")) as object;
    const taken = await desk.post(said, { text: "Look:", cards: [paired] });
    expect(taken.statusCode).toBe(201);
  });
});
