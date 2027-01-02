import { describe, expect, test } from "bun:test";
import type { Decisions, Message } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import type { Confirming } from "@/lib/api.ts";
import { confirming, numbersWords, sendWords, unsaid } from "@/lib/decisions.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, isOlder } from "@/lib/desk.ts";
import { cardCome, openItems, rowWords } from "@/lib/open-items.ts";
import { AskCard } from "./AskCard.tsx";
import { DecisionsCard } from "./DecisionsCard.tsx";

/* What a card with decisions to confirm says, as it stands, and when an ask can be sent. */

const at = (hour: number) => new Date(2026, 0, 5, hour).toISOString();
const now = Date.parse(at(14));

const decisions = (change: Partial<Decisions> = {}): Decisions => ({
  id: "d",
  thread: "t",
  message: "m",
  title: "Three choices the map made",
  why: "These were open.",
  blocks: "The printer",
  if_silent: "I go on with the back.",
  keep_label: "Keep",
  items: [
    { statement: "The trail is red", detail: "As on the signs.", alternative: "Blue" },
    { statement: "Huts have no phone numbers", detail: null, alternative: null },
    { statement: "The legend is at the left", detail: null, alternative: "At the right" },
  ],
  asked_at: at(9),
  answer: null,
  withdrawn: null,
  ...change,
});
const answered = (changed: { n: number; words: string | null }[]): Decisions["answer"] => ({
  at: at(13),
  by: "sam@example.com",
  kept: [1, 2, 3].filter((number) => !changed.some(({ n }) => n === number)),
  changed,
  stage: null,
});

/** As it is, or with what the person had flipped before they took it back. */
function html(given: Decisions, flipped?: Confirming): string {
  const desk = new Desk();
  if (flipped) {
    desk.answerDecisions(given, flipped);
    desk.undoDecisions(given.id);
  }
  return renderToStaticMarkup(
    <DeskContext value={desk}>
      <DecisionsCard decisions={given} now={now} />
    </DeskContext>,
  );
}
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");

const item = (id: string, hour: number, card: object) =>
  ({ message: "m", since: at(hour), card: { id, ...card } }) as never;
const message = (given: Decisions) =>
  ({
    run: null,
    cards: [{ id: "c", kind: "decisions", decisions: given }],
  }) as unknown as Message;
/** An ask of two options, drawn. */
const card = (change: object) => {
  const ask = {
    id: "a",
    text: "Which extras?",
    why: null,
    blocks: null,
    if_silent: null,
    options: [{ label: "Food" }, { label: "Maps" }],
    recommended: null,
    multi: true,
    allow_none: false,
    answer: null,
    withdrawn: null,
    ...change,
  };
  return renderToStaticMarkup(
    <DeskContext value={new Desk()}>
      <AskCard ask={ask as never} now={now} />
    </DeskContext>,
  );
};

describe("before it is answered", () => {
  test("every line is kept, and one button confirms them all", () => {
    const shown = html(decisions());
    expect(shown.match(/aria-label="\d\. [^"]*: keep"/gu)).toHaveLength(3);
    expect(shown).not.toContain("<input");
    expect(shown).toContain('aria-disabled="false"');
    const said = words(shown);
    expect(said).toContain("Waiting on this: The printer");
    expect(said).toContain("As on the signs.");
    expect(said).toContain(" Confirm all If you say nothing: I go on with the back.");
    expect(said).toContain("Confirming approves nothing outside the Desk.");
    // What the bot would do instead is there once it is asked for.
    expect(said).not.toContain("Blue");
  });

  test("a flipped line has room for words, and shows what the bot offers", () => {
    const shown = html(decisions(), { changed: [{ n: 1 }, { n: 2, words: "For some" }] });
    expect(shown).toContain('aria-label="1. The trail is red: change"');
    expect(shown).toContain('aria-label="3. The legend is at the left: keep"');
    expect(shown.match(/<input/gu)).toHaveLength(2);
    expect(shown).toContain('value="For some"');
    expect(words(shown)).toContain("Instead: Blue");
    expect(words(shown)).toContain("Send: keep 1, change 2");
    expect(shown).toContain('aria-disabled="false"');
  });

  test("words are needed where the bot offers nothing, and the card says for which", () => {
    const shown = html(decisions(), { changed: [{ n: 1 }, { n: 2 }] });
    expect(shown).toContain('aria-disabled="true"');
    expect(words(shown)).toContain("Say what you want instead of 2.");
  });

  test("points out letters that can pass for others", () => {
    expect(words(html(decisions()))).not.toContain("Look closely");
    const items = [{ statement: "Send it to ex\u0430mple.com", detail: null, alternative: null }];
    expect(words(html(decisions({ items })))).toContain("Look closely");
  });
});

describe("after it", () => {
  test("says that all were confirmed, and has nothing to press", () => {
    const shown = html(decisions({ answer: answered([]) }));
    expect(words(shown)).toContain("You confirmed all 3, 1:00 pm.");
    expect(shown.match(/Kept: /gu)).toHaveLength(3);
    expect(shown).not.toContain("<button");
    expect(words(shown)).not.toContain("If you say nothing");
  });

  test("shows each with its outcome, in the person's words or the bot's", () => {
    const answer = answered([
      { n: 1, words: null },
      { n: 2, words: "For some" },
    ]);
    const said = words(html(decisions({ answer })));
    expect(said).toContain("Changed: 1. The trail is red Instead: Blue");
    expect(said).toContain("Changed: 2. Huts have no phone numbers You said: For some");
    expect(said).toContain("Kept: 3. The legend");
    expect(said).toContain("You kept 1 and changed 2, 1:00 pm.");
  });

  test("withdrawn, it says why", () => {
    const withdrawn = { at: at(13), reason: "You wrote it" };
    const shown = html(decisions({ withdrawn }));
    expect(words(shown)).toContain("Withdrawn, 1:00 pm: You wrote it");
    expect(shown).not.toContain("<button");
  });
});

test("the bot's own word for Keep stands wherever the card names it", () => {
  const own = { keep_label: "Drop" };
  const open = html(decisions(own), { changed: [{ n: 1 }] });
  expect(open).toContain('aria-label="1. The trail is red: change"');
  expect(open).toContain('aria-label="3. The legend is at the left: drop"');
  expect(words(open)).toContain("Drop Change");
  expect(words(open)).toContain("Send: drop 2, change 1");
  expect(words(html(decisions(own)))).toContain(" Confirm all ");
  const some = words(html(decisions({ ...own, answer: answered([{ n: 1, words: null }]) })));
  expect(some).toContain("Changed: 1. The trail is red");
  expect(some).toContain("Drop: 2. Huts");
  expect(some).toContain("You chose: drop 2, change 1, 1:00 pm.");
  const all = words(html(decisions({ ...own, answer: answered([]) })));
  expect(all).toContain("You confirmed all 3: drop, 1:00 pm.");
  for (const shown of [open, some, all]) {
    expect(shown).not.toMatch(/Kept|: keep/u);
  }
});

test("the button, the numbers and what is sent", () => {
  expect(sendWords(6, 0, ["keep", "change"])).toBe("Confirm all");
  expect(sendWords(6, 2, ["keep", "change"])).toBe("Send: keep 4, change 2");
  expect(sendWords(6, 6, ["keep", "change"])).toBe("Send: change all 6");
  expect([[3], [3, 6], [1, 3, 6]].map(numbersWords)).toEqual(["3", "3 and 6", "1, 3 and 6"]);
  const flipped = { 11: " a ", 2: " ", 1: "" };
  expect(confirming(flipped)).toEqual({ changed: [{ n: 1 }, { n: 2 }, { n: 11, words: "a" }] });
  expect(unsaid(decisions().items, { 1: "", 2: " ", 3: "x" })).toEqual([2]);
});

test("in the drawer it is among the questions, and a newer copy is known", () => {
  const open = { kind: "decisions", decisions: decisions() };
  const ask = { kind: "ask", ask: { text: "Which?", answer: null, withdrawn: null } };
  const items = [item("late", 11, ask), item("mine", 10, open), item("early", 9, ask)];
  const { needs } = openItems(items, {}, now);
  expect(needs.map((one) => one.card.id)).toEqual(["early", "mine", "late"]);
  expect(rowWords(item("mine", 10, open), now)).toMatchObject({
    text: "Three choices the map made",
    words: "To confirm, 3 choices: Three choices the map made. Since 10:00 am",
  });
  const done = decisions({ answer: answered([]) });
  expect(isOlder(message(decisions()), message(done))).toBe(true);
  expect(cardCome({ id: "c", kind: "decisions", decisions: decisions() })).toBe(0);
});

describe("an ask where several can be chosen", () => {
  test("says why it cannot be sent with nothing ticked", () => {
    const shown = card({});
    expect(shown).toContain('disabled=""');
    expect(shown).toMatch(/aria-describedby="([^"]+)-missing"/u);
    expect(words(shown)).toContain("Tick at least one, or use your own words.");
  });

  test("can be sent with nothing ticked where the bot allows it", () => {
    const shown = card({ allow_none: true });
    expect(shown).not.toContain('disabled=""');
    expect(words(shown)).toContain("Answer: none of these");
    const answer = { at: at(13), by: "sam", chosen: [], words: null, in_message: null };
    expect(words(card({ allow_none: true, answer }))).toContain("None of these");
  });

  test("with no options says that it waits for words", () => {
    expect(words(card({ multi: false, options: [] }))).toContain("Write something first.");
  });
});
