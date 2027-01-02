import { describe, expect, test } from "bun:test";
import type { Message } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { ToLatest } from "@/components/ToLatest.tsx";
import { type Look, NOT_LOOKED, look } from "./latest.ts";

/* The button to the latest message: when it shows, what it counts, and where it goes. */

const said = (landed: number | null, author: Message["author"] = "bot") =>
  ({ id: `m${landed}`, author, landed }) as Message;
const upTo = (last: number) => Array.from({ length: last }, (_, i) => said(i + 1));

/** At the end of a chat with ten answers, all read. The view is 600 high. */
const END: Look = {
  messages: upTo(10),
  unread: null,
  isLineThere: false,
  isLineBelow: false,
  toEnd: 0,
  room: 600,
  isAtEnd: true,
  isOnTheWay: false,
};
const up = (toEnd: number, change: Partial<Look> = {}): Look => ({
  ...END,
  toEnd,
  isAtEnd: false,
  ...change,
});
/** One look after another, as the person scrolls and things land. */
const after = (...looks: Look[]) => looks.reduce(look, NOT_LOOKED);

const draw = (count: number, isShown = true) =>
  renderToStaticMarkup(<ToLatest isShown={isShown} count={count} onGo={() => {}} />);

describe("when it shows", () => {
  test("not at the end, nor up to a screen above it", () => {
    expect(after(END).isShown).toBe(false);
    expect(after(END, up(600)).isShown).toBe(false);
  });

  test("more than a screen above it, and then until the end is in view", () => {
    expect(after(END, up(601)).isShown).toBe(true);
    expect(after(END, up(601), up(200)).isShown).toBe(true);
    expect(after(END, up(601), up(200), { ...END, toEnd: 40 }).isShown).toBe(false);
  });

  test("at less than a screen once something new is below", () => {
    expect(after(END, up(300, { messages: upTo(11) }))).toMatchObject({ isShown: true, count: 1 });
  });
});

describe("what it counts", () => {
  test("the answers that landed since the end was in view", () => {
    expect(after(END, up(900))).toMatchObject({ count: 0, to: "end" });
    expect(after(END, up(900), up(1500, { messages: upTo(13) }))).toMatchObject({
      count: 3,
      to: "end",
    });
  });

  test("no steps, and nothing of the person's", () => {
    const messages = [...upTo(10), said(null), said(11, "person")];
    expect(after(END, up(900, { messages })).count).toBe(0);
  });

  test("nothing any more once the end was in view", () => {
    const messages = upTo(13);
    expect(
      after(END, up(900, { messages }), { ...END, messages }, up(900, { messages })).count,
    ).toBe(0);
  });

  test("no earlier page that is loaded", () => {
    const newer = upTo(60).slice(50);
    const start = { ...END, messages: newer };
    expect(after(start, up(900, { messages: newer }), up(900, { messages: upTo(60) })).count).toBe(
      0,
    );
  });
});

describe("where a link led far back", () => {
  test("it shows at once, and the end that was in view on the way was not seen", () => {
    const unread = { first: "m8", count: 3 };
    const below = { unread, isLineThere: true, isLineBelow: true };
    const onTheWay = { ...END, unread, isLineThere: true, isOnTheWay: true };
    expect(after(onTheWay, up(5000, below))).toMatchObject({ isShown: true, count: 3, to: "line" });
    // What lands then is new as well.
    expect(after(onTheWay, up(5000, { ...below, messages: upTo(11) })).count).toBe(4);
  });

  test("with nothing unread it has no count and goes to the end", () => {
    expect(after({ ...END, isOnTheWay: true }, up(5000))).toMatchObject({
      isShown: true,
      count: 0,
      to: "end",
    });
  });
});

describe("the line New", () => {
  const unread = { first: "m2", count: 9 };
  const inView = up(3000, { unread, isLineThere: true });

  test("once it was in view it is not gone to again, and only what lands later counts", () => {
    expect(after(inView)).toMatchObject({ isShown: true, count: 0, to: "end" });
    expect(after(inView, { ...inView, isLineBelow: true })).toMatchObject({ count: 0, to: "end" });
    expect(after(inView, { ...inView, messages: upTo(12) })).toMatchObject({ count: 2, to: "end" });
  });

  test("one from a return to the page is gone to, as it is another", () => {
    const later = up(3000, {
      unread: { first: "m11", count: 2 },
      messages: upTo(12),
      isLineThere: true,
      isLineBelow: true,
    });
    expect(after(inView, later)).toMatchObject({ count: 2, to: "line" });
  });
});

describe("the button", () => {
  test("says where it goes and how much is new", () => {
    expect(draw(0)).toContain('aria-label="Jump to latest"');
    expect(draw(1)).toContain('aria-label="Jump to latest, 1 new message"');
    expect(draw(3)).toContain('aria-label="Jump to latest, 3 new messages"');
  });

  test("shows at most 9+", () => {
    expect(draw(9)).toContain(">9</span>");
    expect(draw(10)).toContain(">9+</span>");
    expect(draw(0)).not.toContain("<span");
  });

  test("is not there when it is not shown", () => {
    expect(draw(3, false)).toBe("");
  });
});
