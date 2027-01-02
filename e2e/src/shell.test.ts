import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * Going to a card moves the conversation and nothing around it: the app stays where it is in its
 * window, whatever its height.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });

let number = 0;
/** A long chat with two builders, one near its beginning and one in its middle, and an ask. */
function long() {
  number += 1;
  const { thread } = say(`Get the trail page ready ${number}`);
  const talk = (n: number) => {
    for (let i = 0; i < n; i++) say(`Message ${i}, which goes on for a while`, thread);
  };
  talk(4);
  desk.app.store.startWork(thread, { ref: `map-${number}`, label: "Builder: the map" });
  talk(20);
  desk.app.store.startWork(thread, { ref: `legend-${number}`, label: "Builder: the legend" });
  talk(20);
  const { messages } = desk.app.store.messages(thread);
  const ask = { kind: "ask" as const, text: "Which weekend?", why: "The hut opens its book." };
  desk.app.store.postFromBot(thread, { answers: messages.at(-1)?.id, cards: [ask] });
  talk(20);
  desk.app.store.markRead(PERSON, thread, desk.app.store.latestCursor());
  return thread;
}

/** How far anything around the conversation has moved, and how far it could. */
const shell = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector("#root > div")?.getBoundingClientRect();
    const root = document.documentElement;
    const moved = [...document.querySelectorAll("*")].filter(
      (element) => element.scrollTop !== 0 && element.querySelector("[aria-label=Conversation]"),
    ).length;
    return {
      window: scrollY,
      page: document.scrollingElement?.scrollTop,
      room: root.scrollHeight - innerHeight,
      box: box && [box.x, box.y, box.width - innerWidth, box.height - innerHeight],
      /** Only the one the conversation is in. */
      moved: moved <= 1,
    };
  });
const STILL = { window: 0, page: 0, room: 0, box: [0, 0, 0, 0], moved: true };

/** The card is marked, and all of it is in view in the conversation. */
async function landed(page: Page, words: string) {
  const card = page.locator("div[id^=c-].outline-ink", { hasText: words });
  await card.waitFor();
  const [inner, outer] = await card.evaluate((element) => {
    let box = element.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    return [element, box ?? element].map((one) => {
      const { top, bottom } = one.getBoundingClientRect();
      return { top, bottom };
    });
  });
  if (!inner || !outer) throw new Error("There is no card.");
  expect(inner.top).toBeGreaterThanOrEqual(outer.top);
  expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
}

for (const [name, viewport] of [
  ["a desktop", DESKTOP],
  ["a short window", { width: 1440, height: 600 }],
  ["a phone", PHONE],
] as const) {
  test(`on ${name}, each row of the drawer moves only the conversation`, async () => {
    const thread = long();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    const control = page.getByRole("button", { name: /^Open items: 3/ });
    await control.waitFor();
    expect(await shell(page)).toEqual(STILL);
    const isSheet = viewport === PHONE;
    const drawer = page.getByRole(isSheet ? "dialog" : "complementary", { name: "Open items" });
    for (const words of ["Builder: the map", "Builder: the legend", "Which weekend?"]) {
      if (!(await drawer.isVisible())) await control.click();
      await drawer.getByRole("button", { name: new RegExp(words.replace("?", "\\?")) }).click();
      await landed(page, words);
      expect([words, await shell(page)]).toEqual([words, STILL]);
      if (isSheet) {
        await drawer.waitFor({ state: "detached" });
      } else {
        const box = await drawer.boundingBox();
        expect([(box?.x ?? 0) + (box?.width ?? 0), (box?.y ?? 0) + (box?.height ?? 0)]).toEqual([
          viewport.width,
          viewport.height,
        ]);
      }
    }
  });

  test(`on ${name}, a link to a message and one to a card move only the conversation`, async () => {
    const thread = long();
    const { messages } = desk.app.store.messages(thread);
    const asked = messages.find(({ cards }) => cards[0]?.kind === "ask");
    const found = messages[30];
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}?m=${found?.id}`);
    await page.locator(`#m-${found?.id}`).waitFor();
    expect(await shell(page)).toEqual(STILL);
    await page.goto(`${desk.url}/chat/${thread}?m=${asked?.id}&c=${asked?.cards[0]?.id}`);
    await landed(page, "Which weekend?");
    expect(await shell(page)).toEqual(STILL);
  });

  test(`on ${name}, nothing can move the app in its window`, async () => {
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${long()}`);
    await page.locator("li[id^=m-]").first().waitFor();
    // What the browser does by itself when something far down gets the focus or is searched for.
    await page.evaluate(() => {
      for (const element of document.querySelectorAll("li[id^=m-], .sr-only, textarea")) {
        element.scrollIntoView({ block: "start" });
      }
      scrollTo(0, 5000);
    });
    expect(await shell(page)).toEqual({ ...STILL, moved: expect.any(Boolean) });
    await page.getByLabel("Write back").fill("Still here");
    expect(await shell(page)).toEqual({ ...STILL, moved: expect.any(Boolean) });
  });
}
