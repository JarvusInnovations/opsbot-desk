import { describe, expect, test } from "bun:test";
import {
  CHECK_STATES,
  type Message,
  type Reference,
  type ReferenceCheck,
} from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { answerWords } from "@/lib/ask.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, isOlder } from "@/lib/desk.ts";
import { ReferencesContext, standing, withReferences } from "@/lib/references.ts";
import { DocumentText, MessageText } from "./Markdown.tsx";
import { CheckList, ReferenceCard } from "./Reference.tsx";

/* How a pull request or an issue is drawn in a message and on its card. */

const PR = "https://github.com/example/trail/pull/12";

const reference = (change: Partial<Reference> = {}): Reference => ({
  id: "r",
  repo: "example/trail",
  number: 12,
  type: "pr",
  tag: "TRAIL",
  state: "open",
  title: "Night colors",
  checks: "passing",
  check_list: [],
  check_count: 0,
  review: "approved",
  conflicts: false,
  merge: null,
  looked: null,
  opened_at: null,
  rev: 2,
  ...change,
});

const chat = (text: string, ...known: Reference[]) =>
  renderToStaticMarkup(
    <ReferencesContext value={withReferences({}, known)}>
      <MessageText text={text} />
    </ReferencesContext>,
  );
/** The words alone, as they are seen. */
const seen = (html: string) =>
  html
    .replaceAll(/<span class="sr-only">[^<]*<\/span>/gu, "")
    .replaceAll(/<[^>]+>/gu, "")
    .replaceAll("\u00A0", " ");

describe("an address in a message", () => {
  test("is short, leads where it was written to lead, and says how the item stands", () => {
    const html = chat(`See ${PR}#issuecomment-9.`, reference());
    expect(seen(html)).toBe("See TRAIL PR#12.");
    expect(html).toContain(`href="${PR}#issuecomment-9"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain("Pull request, Open, Checks passing, Approved: ");
    expect(html).toContain('data-reference="pr open" data-checks="passing"');
  });

  test("goes by the repository's name without a tag, and by what GitHub says it is", () => {
    expect(seen(chat(PR, reference({ tag: null })))).toBe("example/trail PR#12");
    expect(seen(chat(PR.replace("pull", "issues"), reference()))).toBe("TRAIL PR#12");
    expect(seen(chat(PR.replace("pull", "issues")))).toBe("example/trail#12");
  });

  test("the words of a link stay, and get the drawing", () => {
    const html = chat(`[the **new** colors](${PR})`, reference({ state: "merged", checks: null }));
    expect(seen(html)).toBe("the new colors");
    expect(html).toContain('data-reference="pr merged"');
    // Also when the words are an address.
    expect(seen(chat(`[${PR}](${PR})`, reference()))).toBe(PR);
  });

  test("is left alone in code, in a file, and when it names no item", () => {
    for (const text of [`\`${PR}\``, `\`\`\`\n${PR}\n\`\`\``, "https://github.com/example/trail"]) {
      const html = chat(text, reference());
      expect(html).not.toContain("data-reference");
      expect(seen(html)).toContain("https://github.com/example/trail");
    }
    expect(renderToStaticMarkup(<DocumentText text={PR} />)).not.toContain("data-reference");
  });

  test("that the Desk does not follow says that its state is not known", () => {
    expect(chat(PR)).toContain("Pull request, State not known: ");
  });
});

describe("how an item stands", () => {
  test("is a shape and words of its own for each state", () => {
    const states = [
      ["pr", "open"],
      ["pr", "draft"],
      ["pr", "merged"],
      ["pr", "closed"],
      ["issue", "open"],
      ["issue", "done"],
      ["issue", "not_planned"],
      ["pr", "unknown"],
    ] as const;
    const drawings = states.map(([type, state]) => {
      const html = chat(PR, reference({ type, state, checks: null, review: null }));
      return /<svg[^>]*>(?<shape>.*?)<\/svg>/u.exec(html)?.groups?.shape;
    });
    expect(new Set(drawings).size).toBe(states.length);
    const words = states.map(([type, state]) =>
      [type, ...standing({ state, checks: null, review: null })].join(" "),
    );
    expect(new Set(words).size).toBe(states.length);
  });

  test("the checks are a shape as well", () => {
    const marks = (["passing", "failing", "pending"] as const).map(
      (checks) => chat(PR, reference({ checks })).split("<svg")[2],
    );
    expect(new Set(marks).size).toBe(3);
  });
});

const card = (posted: Reference, known: Reference[] = [], line?: string) =>
  renderToStaticMarkup(
    <ReferencesContext value={withReferences({}, known)}>
      <ReferenceCard
        reference={posted}
        said={line === undefined ? undefined : { title: "As the bot called it", line }}
      />
    </ReferencesContext>,
  );

describe("a card", () => {
  test("shows the title, the name and how it stands, as the page knows it now", () => {
    expect(seen(card(reference()))).toBe(
      "Night colorsTRAIL PR#12 · Open · Checks passing · Approved",
    );
    const merged = reference({ state: "merged", checks: null, review: null, rev: 3 });
    expect(seen(card(reference(), [merged]))).toBe("Night colorsTRAIL PR#12 · Merged");
    expect(seen(card(merged, [reference()]))).toContain("Merged");
    expect(card(reference())).toContain(`href="${PR}"`);
  });

  test("shows the bot's words only while nothing better is known", () => {
    const unknown = reference({ state: "unknown", title: null, checks: null, review: null });
    expect(seen(card(unknown))).toBe("TRAIL PR#12State not known");
    expect(seen(card(unknown, [], "Ready"))).toBe(
      "As the bot called itTRAIL PR#12 · State not known · Ready",
    );
    expect(seen(card(reference(), [], "Ready"))).not.toContain("Ready");
  });
});

const check = (name: string, state: ReferenceCheck["state"], url: string | null = null) => ({
  name,
  state,
  url,
});
const listed = (...list: ReferenceCheck[]) =>
  reference({ check_list: list, check_count: list.length });
/** What a screen reader says of each row. */
const rows = (html: string) =>
  [...html.matchAll(/<span class="sr-only">(?<words>[^<]*)<\/span>/gu)].map(
    (row) => row.groups?.words,
  );

const under = (canMerge: boolean, change: Partial<Reference>) =>
  seen(
    renderToStaticMarkup(
      <DeskContext value={new Desk()}>
        <ReferenceCard reference={reference(change)} said={undefined} canMerge={canMerge} />
      </DeskContext>,
    ),
  );

describe("the button on the card of a message", () => {
  const merge = {
    repo: "example/trail",
    number: 12,
    head: "a1".repeat(20),
    base: "develop",
    state: "ready",
    unseen: false,
    reviews_unseen: false,
    unchecked: false,
  } as const;
  const NAME = "Merge example/trail #12 into develop";
  test("names what it merges, and says nothing of a step", () => {
    const words = under(true, { merge, looked: { head: merge.head, base: merge.base } });
    expect(words).toContain(`${NAME}A merge commit of a1a1a1a, in your name. It cannot be`);
    expect(words).not.toContain("step");
  });
  test("is not there on a step's card, for an issue, or without a token to merge with", () => {
    expect(under(false, { merge })).not.toContain("Merge ");
    expect(under(true, { type: "issue" })).not.toContain("Merge ");
    expect(under(true, {})).not.toContain("Merge ");
  });
  test("is not there where GitHub would not merge it, and the card says why", () => {
    const words = under(true, { merge: { ...merge, state: "draft" } });
    expect(words).toContain("it is a draft");
    expect(words).not.toContain(NAME);
  });
});

test("the page keeps the newest of each item, and all of one from another store", () => {
  const known = withReferences({}, [reference({ rev: 5 })]);
  expect(withReferences(known, [reference({ rev: 4, state: "draft" })])).toBe(known);
  const [other] = Object.values(withReferences(known, [reference({ id: "other", rev: 1 })]));
  expect(other?.id).toBe("other");
});

describe("the checks on a card", () => {
  test("are listed while one runs, waits or has failed", () => {
    for (const state of ["running", "queued", "failed", "cancelled"] as const) {
      const html = card(listed(check("Build", state), check("Lint", "passed")));
      expect(rows(html)).toEqual([`Build: ${state}`, "Lint: passed"]);
      expect(html).toContain(`data-check="${state}"`);
    }
  });

  test("are not when all have passed or were skipped, and when there are none", () => {
    for (const item of [
      listed(check("Build", "passed"), check("Docs", "skipped")),
      listed(),
      reference({ state: "merged" }),
    ]) {
      expect(card(item)).not.toContain("<ul");
    }
  });

  test("are eight at most, in their order, and then how many more there are", () => {
    const list = [
      check("Z", "failed"),
      check("A", "running"),
      ...Array.from({ length: 7 }, (_, i) => check(`Passed ${i}`, "passed")),
    ];
    const html = card(reference({ check_list: list, check_count: 13 }));
    expect(rows(html).slice(0, 3)).toEqual(["Z: failed", "A: running", "Passed 0: passed"]);
    expect(rows(html)).toHaveLength(8);
    expect(seen(html)).toEndWith("and 5 more");
    const eight = card(reference({ check_list: list.slice(0, 8), check_count: 8 }));
    expect(seen(eight)).not.toContain("more");
  });

  test("lead to their own page when they have one, beside the link of the card", () => {
    const url = "https://github.com/example/trail/runs/1";
    const html = card(listed(check("Build", "failed", url), check("ci/map", "failed")));
    expect(html.match(/<a /gu)).toHaveLength(2);
    expect(html).toContain(`</a></div><ul`);
    expect(html).toContain(`href="${url}" target="_blank" rel="noopener noreferrer"`);
  });

  test("are one link to all of them where the person points with a finger", () => {
    const own = check("Build", "failed", "https://github.com/example/trail/runs/1");
    const html = renderToStaticMarkup(
      <CheckList rows={[own, check("ci/map", "running")]} more={3} all={`${PR}/checks`} />,
    );
    expect(html.match(/<a /gu)).toHaveLength(1);
    expect(html).toStartWith(`<a href="${PR}/checks" target="_blank" rel="noopener noreferrer"`);
    expect(rows(html)).toEqual(["Build: failed", "ci/map: running"]);
    expect(seen(html)).toEndWith("and 3 more");
  });

  test("each state has a shape of its own", () => {
    const shapes = CHECK_STATES.map((state) =>
      card(listed(check("A", "failed"), check("B", state)))
        .split("<svg")
        .at(-1),
    ).map((html) => /<svg?|>(?<shape>.*?)<\/svg>/u.exec(html ?? "")?.groups?.shape);
    expect(new Set(shapes).size).toBe(CHECK_STATES.length);
  });
});

test("an older copy of a reference never takes the place of a newer one", () => {
  const known = withReferences({}, [reference({ rev: 3, state: "merged" })]);
  expect(withReferences(known, [reference({ rev: 2 })])).toBe(known);
  expect(Object.values(withReferences(known, [reference({ rev: 4 })]))).toMatchObject([{ rev: 4 }]);
});

/** A message with an ask, answered or not. */
const message = (answer: object | null) =>
  ({ cards: [{ kind: "ask", ask: { answer, withdrawn: null } }] }) as unknown as Message;

describe("an ask", () => {
  const options = [{ label: "The first" }, { label: "The second" }];
  test.each([
    [{ chosen: [2] }, "2. The second"],
    [{ chosen: [1, 2] }, "1. The first; 2. The second"],
    [{ chosen: [1], words: "Early" }, "1. The first, and your own words"],
    [{ chosen: [], words: "Neither" }, "your own words"],
  ])("%j is %s", (answer, words) => {
    expect(answerWords({ options }, answer)).toBe(words);
  });

  test("from before its answer never takes the place of the answered one", () => {
    expect(isOlder(message(null), message({}))).toBe(true);
    expect(isOlder(message({}), message(null))).toBe(false);
  });
});
