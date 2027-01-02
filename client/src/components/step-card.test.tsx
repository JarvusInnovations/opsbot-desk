import { describe, expect, test } from "bun:test";
import type { Message, Reference, StepAnswer, YourStep } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { cardCome } from "@/lib/open-items.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, isOlder } from "@/lib/desk.ts";
import { ReferencesContext, withReferences } from "@/lib/references.ts";
import { beginningOf, dayAhead, dueWords, historyOf, piecesOf } from "@/lib/step.ts";
import { StepCard } from "./StepCard.tsx";

/* What a card with a step only the person can take says, as it stands. */

const at = (hour: number, day = 5) => new Date(2026, 0, day, hour).toISOString();
const now = Date.parse(at(14));

const step = (change: Partial<YourStep> = {}): YourStep => ({
  id: "s",
  thread: "t",
  message: "m",
  title: "Create a token",
  why: "The map shows states.",
  waits: "The states on the map",
  how: ["Open [the page](https://example.com/tokens) and choose New.", "Save it."],
  link: "https://example.com/tokens/new",
  copy: [{ label: "The lines", text: "<b>key</b>: 1\n  two" }],
  returns: "The path of the file",
  returns_optional: false,
  due: "2026-01-09",
  asked_at: at(9),
  answers: [],
  withdrawn: null,
  record: null,
  looked: null,
  ...change,
});
const RECORD = {
  sheet: "tasks",
  id: "map-token",
  title: "Get the map a token",
  url: "https://example.com/tasks/map-token",
  closed: null,
};
const answer = (number: number, change: Partial<StepAnswer> = {}): StepAnswer => ({
  id: `a${number}`,
  number,
  at: at(9 + number),
  by: "sam@example.com",
  answer: "done",
  words: null,
  value: null,
  day: null,
  until: null,
  check: null,
  merge: null,
  stage: null,
  ...change,
});
const later = (number: number, day: number) =>
  answer(number, { answer: "later", day: `2026-01-0${day}`, until: at(0, day) });
const failed = answer(1, {
  value: "/tmp/a",
  words: "It ends in May",
  check: { at: at(11), ok: false, text: "There is no such file" },
});

const html = (given: YourStep) =>
  renderToStaticMarkup(
    <DeskContext value={new Desk()}>
      <StepCard step={given} now={now} />
    </DeskContext>,
  );
const words = (given: YourStep) =>
  html(given)
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ");

describe("the card", () => {
  test("shows all it takes to do the step, and never pastes HTML", () => {
    const shown = html(step());
    expect(shown).toContain('aria-label="Your step: Create a token"');
    expect(shown).toContain('href="https://example.com/tokens"');
    expect(shown).toContain('aria-label="Open example.com in a new tab"');
    expect(shown).toContain('aria-label="Copy: The lines"');
    expect(shown).toContain("&lt;b&gt;key&lt;/b&gt;: 1\n  two");
    expect(shown.match(/target="_blank" rel="noreferrer"/gu)).toHaveLength(2);
    const said = words(step());
    expect(said).toContain("Waiting on this: The states on the map Due Fri, Jan 9 ");
    expect(said).toContain("Never paste a secret here.");
    expect(said).toContain("It approves nothing.");
    expect(said).not.toContain("Before this");
  });

  test("cannot be said done without the text the bot asked for", () => {
    const shown = html(step());
    const [done = ""] = /<button[^>]*>Done</u.exec(shown) ?? [];
    expect(done).toContain('aria-disabled="true"');
    // Why is on the card, and is the description of the button.
    const [, why] = /aria-describedby="([^"]+)"/u.exec(done) ?? [];
    expect(why).toBeTruthy();
    expect(shown).toMatch(
      new RegExp(`<p id="${why}"[^>]*>Enter (<!-- -->)?The path of the file`, "u"),
    );
    expect(words(step())).toContain("Enter The path of the file first");
    expect(shown).toContain('required=""');
    expect(words(step())).not.toContain("(optional)");
  });

  test.each<[string, Partial<YourStep>]>([
    ["an optional text", { returns_optional: true }],
    ["no text", { returns: null }],
  ])("can be said done at once when the bot asked for %s", (_, change) => {
    const shown = html(step(change));
    const [done = ""] = /<button[^>]*>Done</u.exec(shown) ?? [];
    expect(done).toContain('aria-disabled="false"');
    expect(done).not.toContain("aria-describedby");
    expect(shown).not.toContain('required=""');
    expect(words(step(change))).not.toMatch(/Enter .* first/u);
    expect(words(step(change)).includes("The path of the file (optional)")).toBe(
      change.returns !== null,
    );
  });

  test("points out letters that can pass for others", () => {
    expect(words(step())).not.toContain("Look closely");
    for (const change of [
      { title: "Open ex\u0430mple.com" },
      { why: "For ex\u0430mple.com" },
      { how: ["Open ex\u0430mple.com"] },
      { copy: [{ label: "The address", text: "ex\u0430mple.com" }] },
    ]) {
      expect(words(step(change))).toContain("Look closely: “ex\u0430mple.com”");
    }
  });

  test.each<[string, Partial<YourStep>, string[], string[]]>([
    [
      "done",
      { answers: [{ ...failed, check: null }] },
      ["Done, not yet checked", "The path of the file: /tmp/a", "You said: It ends in May"],
      ["Waiting on this", "Checked", "Before this"],
    ],
    [
      "checked",
      { answers: [failed, answer(2, { check: { at: at(12), ok: true, text: "It works" } })] },
      ["Done, and checked: It works", "Before this Checked, and not done: There is no such file"],
      ["Waiting on this", "Later"],
    ],
    [
      "not done",
      { answers: [failed] },
      [
        "Checked, and not done yet: There is no such file 11:00 am",
        "Waiting on this",
        "Before this Done. The path of the file: /tmp/a. “It ends in May” (10:00 am)",
      ],
      ["not yet checked"],
    ],
    [
      "cannot",
      { answers: [answer(1, { answer: "cant", words: "I may not" })] },
      ["Can’t: I may not"],
      ["Waiting on this", "Before this"],
    ],
    [
      "later",
      { answers: [later(1, 7)] },
      ["Later: until Wed, Jan 7", "Show the step"],
      ["Waiting on this", "Before this"],
    ],
    [
      "back from later",
      { answers: [later(1, 5)] },
      ["Your step", "Waiting on this", "Before this Later, until Mon, Jan 5 (10:00 am)"],
      ["Later: until", "Show the step"],
    ],
    [
      "withdrawn",
      { withdrawn: { at: at(10), reason: "The old one works" } },
      ["Withdrawn, 10:00 am: The old one works"],
      ["Waiting on this", "Done"],
    ],
    [
      "done elsewhere",
      {
        answers: [later(1, 7)],
        record: { ...RECORD, closed: { at: at(13), outcome: "You told me on the phone" } },
      },
      [
        "Step for you Create a token Tasks: Get the map a token",
        "Done outside the Desk : You told me on the phone The bot said so, 1:00 pm.",
        "Before this Later, until Wed, Jan 7",
      ],
      ["Waiting on this", "Show the step", "Never paste"],
    ],
  ])("says how it stands: %s", (_, change, has, hasNot) => {
    const said = words(step(change));
    for (const part of has) {
      expect(said).toContain(part);
    }
    for (const part of hasNot) {
      expect(said).not.toContain(part);
    }
  });

  test("names the record it is the face of, and leads to its page", () => {
    const shown = html(step({ record: RECORD }));
    expect(shown).toContain(
      'aria-label="Tasks: Get the map a token. Open example.com in a new tab"',
    );
    // The same words are not said twice, and one that has no page is no link.
    const plain = { ...RECORD, title: "Create a token", url: null };
    expect(words(step({ record: plain }))).toContain("Create a token Tasks The map");
    expect(words(step())).not.toContain("Tasks");
  });

  test("keeps every answer and check, the newest first", () => {
    const answers = [later(1, 5), failed, answer(3)];
    const past = historyOf(step({ answers }), "unchecked", now).map(({ words: said }) => said);
    expect(past.map((said) => said.split(/[:.,]/u)[0])).toEqual(["Checked", "Done", "Later"]);
  });
});

const plain = (line: string) =>
  piecesOf(line).map(({ text, href, isCode }) =>
    href ? [text, href] : isCode ? { code: text } : text,
  );

describe("a line of how to do it", () => {
  test.each<[string, (string | string[] | { code: string })[]]>([
    ["Save it.", ["Save it."]],
    ["[Here](https://a.example/b).", [["Here", "https://a.example/b"], "."]],
    [
      "See https://a.example/b, then wait",
      ["See ", ["https://a.example/b", "https://a.example/b"], ", then wait"],
    ],
    ["[Here](http://a.example)", ["[Here](http://a.example)"]],
    ["[Here](javascript:alert(1))", ["[Here](javascript:alert(1))"]],
    ["<b>*No*</b>", ["<b>*No*</b>"]],
    ["Run `npm test`, then wait", ["Run ", { code: "npm test" }, ", then wait"]],
    ["`a``b`", [{ code: "a" }, { code: "b" }]],
    ["Run `npm test", ["Run `npm test"]],
    ["`a` or `b", [{ code: "a" }, " or `b"]],
    ["An empty `` one", ["An empty `` one"]],
    // Beside a link, in its words, and around it.
    [
      "`a`[Here](https://a.example/b)`c`",
      [{ code: "a" }, ["Here", "https://a.example/b"], { code: "c" }],
    ],
    ["https://a.example/`b`", [["https://a.example/", "https://a.example/"], { code: "b" }]],
    ["[The `a` page](https://a.example/b)", [["The `a` page", "https://a.example/b"]]],
    ["`[Here](https://a.example/b)`", [{ code: "[Here](https://a.example/b)" }]],
    ["`curl https://a.example/b`", [{ code: "curl https://a.example/b" }]],
    ["[a `b](https://a.example) c`", ["[a ", { code: "b](https://a.example) c" }]],
    ["`<b>`", [{ code: "<b>" }]],
  ])("%s", (line, pieces) => {
    expect(plain(line)).toEqual(pieces);
  });
});

test("a day is the person's own, and has its year when it is another", () => {
  expect(dayAhead(1, Date.parse(at(23, 31)))).toBe("2026-02-01");
  expect(beginningOf("2026-01-07").toISOString()).toBe(at(0, 7));
  expect(dueWords("2026-01-05", now)).toBe("Due Mon, Jan 5");
  expect(dueWords("2026-01-04", now)).toBe("Was due Sun, Jan 4");
  expect(dueWords("2027-01-04", now)).toBe("Due Mon, Jan 4, 2027");
  expect(dueWords(at(17), now)).toBe("Due Mon, Jan 5, 5:00 pm");
});

test("a copy from before an answer, a stage, a check or the withdrawal is known to be older", () => {
  const stage = (name: "sent" | "reading") => ({ name, at: at(11) });
  const order = [
    step(),
    step({ answers: [{ ...later(1, 7), stage: stage("sent") }] }),
    step({ answers: [{ ...later(1, 7), stage: stage("reading") }] }),
    step({ answers: [later(1, 7)] }),
    step({ answers: [later(1, 7), answer(2, { stage: stage("sent") })] }),
    step({ answers: [later(1, 7), answer(2)] }),
    step({ answers: [later(1, 7), { ...failed, number: 2 }] }),
    step({ answers: [later(1, 7), { ...failed, number: 2 }, answer(3, { stage: stage("sent") })] }),
  ];
  const copies = order.map(
    (one) => ({ cards: [{ id: "c", kind: "step", step: one }] }) as unknown as Message,
  );
  for (const [i, older] of copies.entries()) {
    for (const [j, newer] of copies.entries()) {
      expect([i, j, isOlder(older, newer)]).toEqual([i, j, i < j]);
    }
  }
  const ends = [
    { withdrawn: { at: at(12), reason: null } },
    { record: { ...RECORD, closed: { at: at(12), outcome: null } } },
  ];
  for (const open of [order[0], order[3], order[6]]) {
    const card = (one: object) => ({ id: "c", kind: "step" as const, step: step(one) });
    for (const end of ends) {
      expect(cardCome(card({ ...open, ...end }))).toBeGreaterThan(cardCome(card({ ...open })));
    }
  }
});

const pullAt = (n: number) => `https://github.com/example/trail/pull/${n}`;
const pull = (number: number, change: Partial<Reference> = {}): Reference => ({
  id: `r${number}`,
  repo: "example/trail",
  number,
  type: "pr",
  tag: "TRAIL",
  state: "open",
  title: `Title ${number}`,
  checks: "passing",
  check_list: [],
  check_count: 0,
  review: null,
  conflicts: false,
  merge: null,
  looked: null,
  opened_at: null,
  rev: 2,
  ...change,
});
const MERGED = { checks: null, state: "merged" } as const;
const drawn = (given: YourStep, ...known: Reference[]) =>
  renderToStaticMarkup(
    <DeskContext value={new Desk()}>
      <ReferencesContext value={withReferences({}, known)}>
        <StepCard step={given} now={now} />
      </ReferencesContext>
    </DeskContext>,
  );
const seen = (markup: string) =>
  markup
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll("\u00A0", " ")
    .replaceAll(/\s+/gu, " ");

describe("the pull requests it leads to", () => {
  const merge = step({ title: "Merge it", how: [], link: pullAt(12) });

  test.each<[string, Partial<Reference>, string, string]>([
    ["open and green", {}, "Open · Checks passing", "pr open"],
    ["open and failing", { checks: "failing" }, "Open · Checks failing", "pr open"],
    ["pending", { checks: "pending" }, "Open · Checks running", "pr open"],
    ["a draft", { state: "draft", checks: null }, "Draft", "pr draft"],
    ["in conflict", { conflicts: true }, "Open · Conflicts · Checks passing", "pr open"],
    ["merged", MERGED, "Merged", "pr merged"],
    ["closed", { state: "closed", checks: null }, "Closed, not merged", "pr closed"],
  ])("has the card of its link, and the button: %s", (_, change, line, drawing) => {
    const markup = drawn(merge, pull(12, change));
    expect(seen(markup)).toContain(`Title 12 TRAIL PR#12 · ${line} Open github.com`);
    expect(markup).toContain(`data-reference="${drawing}"`);
    expect(markup.includes("data-conflicts")).toBe(Boolean(change.conflicts));
    expect(markup).toContain('aria-label="Open github.com in a new tab"');
    expect(seen(markup).includes("TRAIL PR#12 is merged.")).toBe(change.state === "merged");
    // It waits for the person, whatever GitHub says.
    expect(markup).toContain('aria-label="Your step: Merge it"');
    expect(markup).toMatch(/<button[^>]*>Done</u);
  });

  test("lists the checks when one failed", () => {
    const list = [{ name: "Browser", state: "failed", url: null }] as const;
    const failing = pull(12, { checks: "failing", check_list: [...list], check_count: 1 });
    expect(drawn(merge, failing)).toContain("Browser: failed");
  });

  test("is the plain link from before when it cannot be read, is an issue or is elsewhere", () => {
    const given = step({ how: [`Merge ${pullAt(12)} first`], link: pullAt(12) });
    const unread = drawn(given);
    expect(unread).not.toContain("data-reference");
    expect(seen(unread)).toContain(`Merge ${pullAt(12)} first`);
    expect(drawn(given, pull(12, { state: "unknown" }))).toBe(unread);
    const issue = pullAt(12).replace("pull", "issues");
    const other = step({ how: [`See ${issue}`], link: issue });
    expect(drawn(other, pull(12, { type: "issue" }))).toBe(drawn(other));
    expect(drawn(step(), pull(12))).toBe(html(step()));
  });

  test("are in their lines, each with its own state, and links keep their words", () => {
    const given = step({
      how: [`Merge ${pullAt(12)}.`, `Then [the colors](${pullAt(13)}), and last ${pullAt(14)}`],
      link: null,
    });
    const markup = drawn(given, pull(12, MERGED), pull(13, { conflicts: true }));
    expect(seen(markup)).toContain("Merge Pull request, Merged: TRAIL PR#12 .");
    expect(seen(markup)).toContain(
      `Then Pull request, Open, Conflicts, Checks passing: the colors , and last ${pullAt(14)}`,
    );
    expect(markup.match(/data-reference=/gu)).toHaveLength(2);
    expect(seen(markup)).toContain("1 of 3 pull requests is merged.");
    expect(seen(markup)).not.toContain("press Done");
    const all = [12, 13, 14].map((n) => pull(n, MERGED));
    expect(seen(drawn(given, ...all.slice(1)))).toContain("2 of 3 pull requests are merged.");
    expect(seen(drawn(given, ...all))).toContain(
      "All 3 pull requests are merged. If that is the whole step, press Done.",
    );
    expect(seen(drawn(given, pull(13)))).not.toContain("merged.");
  });
});

describe("the button that merges", () => {
  const given = step({
    title: "Merge it",
    how: [],
    link: pullAt(12),
    returns: null,
    looked: { head: "a1".repeat(20), base: "develop" },
  });
  const saw = { head: "a1".repeat(20), base: "develop" };
  const ready = {
    ...saw,
    repo: "example/trail",
    number: 12,
    state: "ready",
    unseen: false,
    reviews_unseen: false,
    unchecked: false,
  } as const;
  const NAME = "Merge example/trail #12 into develop";
  const broken = { name: "Browser", state: "failed", url: null } as const;

  test("is there when GitHub would merge it and the person gave a token", () => {
    const text = seen(drawn(given, pull(12, { merge: ready })));
    expect(text).toContain(`${NAME} A merge commit of a1a1a1a, in your name.`);
    expect(seen(drawn(given, pull(12)))).not.toContain("Merge example");
  });

  test("names nothing that failed before the first tap, and is there all the same", () => {
    const change = {
      merge: ready,
      checks: "failing",
      check_list: [broken],
      check_count: 1,
    } as const;
    const text = seen(drawn(given, pull(12, { ...change, check_list: [broken] })));
    expect(text).toContain(NAME);
    expect(text).not.toContain("all the same");
  });

  test.each([
    ["conflicts", "has conflicts"],
    ["blocked", "rules of that branch"],
    ["behind", "brought up to date"],
    ["draft", "it is a draft"],
    ["working_out", "GitHub is working out"],
  ] as const)("is not there, and it says why: %s", (state, why) => {
    const text = seen(drawn(given, pull(12, { merge: { ...ready, state } })));
    expect(text).toContain(why);
    expect(text).not.toContain("Merge example");
  });

  test("waits for the text the bot needs", () => {
    const needs = { ...given, returns: "The version" };
    const markup = drawn(needs, pull(12, { merge: ready }));
    expect(markup).toMatch(
      /<button[^>]*aria-disabled="true"[^>]*>Merge example\/trail #12 into develop</u,
    );
  });

  test("is not on a step that only names one in its lines, nor on one that is answered", () => {
    const inLine = step({ how: [`Merge ${pullAt(12)}`], link: null });
    expect(seen(drawn(inLine, pull(12, { merge: ready })))).not.toContain("Merge example");
    const done = { ...given, answers: [answer(1)] };
    expect(seen(drawn(done, pull(12, { merge: ready })))).not.toContain("Merge example");
  });

  test("says what is new since the person looked, and waits for their word", () => {
    const pushed = { ...ready, head: "b2".repeat(20) };
    const text = seen(drawn(given, pull(12, { merge: pushed })));
    expect(text).toContain("New commits since you looked");
    expect(text).toContain("You saw a1a1a1a. Now it is b2b2b2b.");
    expect(text).not.toContain("Merge example");
    const aimed = seen(drawn(given, pull(12, { merge: { ...ready, base: "main" } })));
    expect(aimed).toContain("It now goes into main");
    expect(aimed).toContain("It went into develop. Now it goes into main.");
    expect(aimed).not.toContain("Merge example");
  });

  test("is named after GitHub's words, whatever the bot wrote", () => {
    const told = { ...given, title: "Merge example/other #3 into develop", why: "It is #3." };
    const markup = drawn(told, pull(12, { repo: "Example/TRAIL", merge: ready }));
    expect(markup).toMatch(/<button[^>]*>Merge example\/trail #12 into develop</u);
  });

  test("leaves what was merged, over what and by whom", () => {
    const merge = {
      repo: "example/trail",
      number: 12,
      ...saw,
      commit: "c0ffee5".padEnd(40, "0"),
      over: ["Browser failed"],
    };
    const text = seen(drawn({ ...given, answers: [answer(1, { merge })] }));
    expect(text).toContain("example/trail #12 into develop, at a1a1a1a, as c0ffee5");
    expect(text).toContain("Merged although: Browser failed");
    expect(text).toContain("sam@example.com");
  });
});
