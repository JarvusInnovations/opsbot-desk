import { describe, expect, test } from "bun:test";
import type { Ask, NeedsItem, Owed, ThreadLink } from "@opsbot-desk/server/api";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk } from "@/lib/desk.ts";
import { ThreadLinksContext, threadAt } from "@/lib/thread-links.ts";
import { AskCard } from "./AskCard.tsx";
import { MessageText } from "./Markdown.tsx";
import { NeedsSection } from "./NeedsYou.tsx";
import { OwedCard } from "./OwedCard.tsx";

/* Another chat among words: the chip, how the chat stands, and the title where there is no link. */

const HERE = "a".repeat(20);
const HUT = "b".repeat(20);
const MAP = "c".repeat(20);
const GONE = "d".repeat(20);
const MESSAGE = "e".repeat(20);
const now = Date.parse("2026-01-05T12:00:00.000Z");

const link = (change: Partial<ThreadLink> = {}): ThreadLink => ({
  id: HUT,
  title: "Hut trip",
  icon: "🛖",
  unread: 0,
  needs: null,
  archived: false,
  messages: [MESSAGE],
  ...change,
});
const draw = (view: ReactNode, links: ThreadLink[] | null = [link()]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>
        <ThreadLinksContext
          value={{ thread: HERE, links: links && new Map(links.map((one) => [one.id, one])) }}
        >
          {view}
        </ThreadLinksContext>
      </DeskContext>
    </MemoryRouter>,
  );
const said = (text: string, links?: ThreadLink[] | null) =>
  draw(<MessageText text={text} />, links);
const words = (markup: string) =>
  markup
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

describe("the chip", () => {
  test("has the icon and the title, and leads to the chat", () => {
    const shown = said(`The dates are in thread:${HUT}.`);
    expect(words(shown)).toBe("The dates are in Chat: 🛖 Hut trip .");
    expect(shown).toContain(`href="/chat/${HUT}"`);
    expect(shown).toContain('data-archived="false"');
    expect(words(shown)).not.toMatch(/Archived|Needs you|unread/u);
  });

  test("leads to a message that is there, and else to the chat alone", () => {
    expect(said(`thread:${HUT}#${MESSAGE}`)).toContain(`href="/chat/${HUT}?at=${MESSAGE}"`);
    expect(said(`thread:${HUT}#${GONE}`)).toContain(`href="/chat/${HUT}"`);
  });

  test("says what is unread and what needs the person", () => {
    const needs = { asks: 1, steps: 0, later: [], approvals: [] };
    expect(words(said(`thread:${HUT}`, [link({ unread: 2, needs })]))).toBe(
      "Chat: 🛖 Hut trip , unread , Needs you",
    );
  });

  test("is muted and says so when the chat is archived", () => {
    const shown = said(`thread:${HUT}`, [link({ archived: true, icon: null })]);
    expect(words(shown)).toBe("Chat: Hut trip , Archived");
    expect(shown).toContain('data-archived="true"');
    expect(shown).toMatch(/class="[^"]*text-muted[^"]*border-dashed/u);
    expect(shown).toContain(`href="/chat/${HUT}"`);
  });

  test("is plain words for a chat that is not there, or not known yet", () => {
    const shown = said(`In thread:${GONE} then`);
    expect(words(shown)).toBe("In unknown chat then");
    expect(shown).not.toContain("<a ");
    expect(words(said(`In thread:${HUT} then`, null))).toBe("In another chat then");
  });

  test("of this very chat leads only to a message", () => {
    const here = [link({ id: HERE })];
    expect(said(`thread:${HERE}`, here)).not.toContain("<a ");
    expect(said(`thread:${HERE}#${MESSAGE}`, here)).toContain(`?at=${MESSAGE}`);
  });

  test("works among marks, and not in code", () => {
    const shown = said(`- **In thread:${HUT}**\n- \`thread:${HUT}\``);
    expect(shown.match(/<a /gu)).toHaveLength(1);
    expect(shown).toContain(`<code>thread:${HUT}</code>`);
  });
});

test("an address is a chat when it is one of this Desk's own", () => {
  const origin = "https://desk.example.com";
  const at = (address: string) => threadAt(address, origin);
  expect(at(`${origin}/chat/${HUT}`)).toEqual({ thread: HUT, message: null });
  expect(at(`${origin}/chat/${HUT}?m=${MESSAGE}`)).toEqual({ thread: HUT, message: MESSAGE });
  expect(at(`${origin}/chat/${HUT}?m=x`)).toEqual({ thread: HUT, message: null });
  for (const other of [
    `https://example.com/chat/${HUT}`,
    `http://desk.example.com/chat/${HUT}`,
    `${origin}/chat/archived`,
    `${origin}/views/${HUT}`,
    "no address",
  ]) {
    expect(at(other)).toBeNull();
  }
});

const ask = (change: Partial<Ask> = {}) =>
  ({
    id: "q",
    text: `As in thread:${HUT}?`,
    why: `thread:${MAP} says so.`,
    blocks: null,
    if_silent: null,
    options: [{ label: `Like thread:${HUT}` }, { label: "Another way" }],
    recommended: null,
    multi: false,
    allow_none: false,
    answer: null,
    withdrawn: null,
    ...change,
  }) as Ask;

describe("on a card", () => {
  test("it is a chip in the words, and the title in a control and a name", () => {
    const shown = draw(<AskCard ask={ask()} now={now} />, [
      link(),
      link({ id: MAP, title: "The map" }),
    ]);
    expect(shown).toContain('aria-label="Question: As in “Hut trip”?"');
    expect(shown.match(/<a /gu)).toHaveLength(2);
    expect(shown).toMatch(/<button[^>]*>(?:(?!<\/button>|<a ).)*Like “Hut trip”/u);
    expect(shown).not.toContain("thread:");
  });

  test("what the bot owes has one too", () => {
    const owed = {
      id: "o",
      what: `Look in thread:${HUT}`,
      waits_on: null,
      promised_at: new Date(now).toISOString(),
      state: "open",
      workers: [],
      nudged: null,
    } as unknown as Owed;
    const shown = draw(<OwedCard owed={owed} now={now} />);
    expect(shown).toContain(`href="/chat/${HUT}"`);
    expect(shown).toContain('aria-label="Nudge: Look in “Hut trip”"');
  });

  test("a row that is a link itself has the title, as far as it is known", () => {
    const item = {
      thread: { id: HERE, title: "Plans", icon: null },
      message: "m",
      since: new Date(now).toISOString(),
      card: { id: "c", kind: "ask", ask: ask() },
    } as unknown as NeedsItem;
    const shown = draw(<NeedsSection items={[item]} now={now} isWholeShown={false} />);
    expect(words(shown)).toContain("As in “Hut trip”?");
    const unknown = draw(<NeedsSection items={[item]} now={now} isWholeShown={false} />, null);
    expect(words(unknown)).toContain("As in “another chat”?");
  });
});
