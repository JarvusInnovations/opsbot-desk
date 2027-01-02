import { describe, expect, test } from "bun:test";
import { hasLeftEnd } from "./scroll.ts";

/* A scroll that no event has told of yet. */

describe("whether a conversation that was at its end was scrolled up", () => {
  const last = { top: 1000, end: 1000 };

  test("not where nothing was looked at yet, nor where it did not move", () => {
    expect(hasLeftEnd(null, { top: 0, end: 1000 })).toBe(false);
    expect(hasLeftEnd(last, last)).toBe(false);
  });

  test("not by what is new below it", () => {
    expect(hasLeftEnd(last, { top: 1000, end: 1600 })).toBe(false);
  });

  test("by a scroll, also where something new landed since", () => {
    expect(hasLeftEnd(last, { top: 300, end: 1000 })).toBe(true);
    expect(hasLeftEnd(last, { top: 300, end: 1600 })).toBe(true);
  });

  test("not by a little, which still counts as the end", () => {
    expect(hasLeftEnd(last, { top: 950, end: 1000 })).toBe(false);
    expect(hasLeftEnd(last, { top: 950, end: 1600 })).toBe(false);
  });

  test("not where the browser moved it up because it got shorter", () => {
    expect(hasLeftEnd(last, { top: 400, end: 400 })).toBe(false);
  });
});
