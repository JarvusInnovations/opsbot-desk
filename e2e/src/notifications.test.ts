import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Notice } from "../../server/src/push.ts";
import { type RunningDesk, startDesk } from "./desk.ts";

/*
 * What a device still shows once its person has read it. The notifications are the browser's own.
 * Each push is what the server would send, handed to the page's worker by the browser's test
 * interface in place of a push service.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
/** What the server asked to have pushed, oldest first. */
const notices: Notice[] = [];
beforeAll(async () => {
  desk = await startDesk({ notifies: true });
  desk.app.push.notify = async (notice) => void notices.push(notice);
});
afterEach(async () => {
  await desk.closePages();
  notices.length = 0;
});
afterAll(() => desk?.close());

/** The Desk on its list, on a device that shows notifications. */
async function device({ live = true } = {}) {
  // A browser runs a worker only on a secure page, and takes localhost for one.
  const url = desk.url.replace("127.0.0.1", "localhost");
  const page = await desk.page();
  await page.context().grantPermissions(["notifications"], { origin: url });
  await page.addInitScript(() => {
    navigator.setAppBadge = async (count) => {
      document.documentElement.dataset.badge = `${count}`;
    };
    navigator.serviceWorker.addEventListener("message", ({ data }) => {
      const { dataset } = document.documentElement;
      if (data.shown) dataset.shown = `${Number(dataset.shown ?? 0) + 1}`;
    });
  });
  if (!live) await page.route("**/api/live*", (route) => route.abort());
  const cdp = await page.context().newCDPSession(page);
  let registrationId = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    registrationId = registrations.at(-1)?.registrationId ?? registrationId;
  });
  await cdp.send("ServiceWorker.enable");
  await page.goto(`${url}/chat/list`);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  return {
    page,
    url,
    /**
     * Delivers every push the server has sent since the last time, and waits until the worker has
     * shown them. Chrome can lose one that is on its way when a page asks for the list, as `shown`
     * does.
     */
    async receive() {
      const count = () => page.evaluate(() => Number(document.documentElement.dataset.shown ?? 0));
      const before = await count();
      const sent = notices.splice(0);
      for (const notice of sent) {
        const data = JSON.stringify(notice);
        await cdp.send("ServiceWorker.deliverPushMessage", { origin: url, registrationId, data });
      }
      await becomes(count, before + sent.length);
    },
  };
}

const shown = (page: Page) =>
  page.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready;
    return (await worker.getNotifications()).map(({ title }) => title).toSorted();
  });
const badge = (page: Page) => page.evaluate(() => document.documentElement.dataset.badge);

/** Asks until the answer is the one that is expected, and fails with the last one. */
async function becomes(ask: () => Promise<unknown>, expected: unknown) {
  for (let tries = 0; tries < 100 && !Bun.deepEquals(await ask(), expected); tries++) {
    await Bun.sleep(50);
  }
  expect(await ask()).toEqual(expected);
}

/** Marks a thread read as the page of another device does. */
async function readElsewhere(thread: string) {
  const { landed } = desk.app.store.messages(thread).messages.at(-1) ?? {};
  const reply = await fetch(`${desk.url}/api/threads/${thread}/read`, {
    method: "PUT",
    headers: { "x-desk": "1", "content-type": "application/json" },
    body: JSON.stringify({ cursor: landed }),
  });
  expect(reply.status).toBe(204);
}

test("opening a thread clears its notification and no other", async () => {
  const { page, url, receive } = await device();
  const hut = await desk.startThread({ title: "Hut trip", text: "Eight beds left." });
  const ferry = await desk.startThread({ title: "Ferry times", text: "At noon." });
  await receive();
  await becomes(() => shown(page), ["Ferry times", "Hut trip"]);
  await becomes(() => badge(page), "2");

  await page.getByRole("link", { name: /Hut trip/ }).click();
  await page.getByRole("list", { name: "Conversation" }).getByText("Eight beds left.").waitFor();
  await becomes(() => shown(page), ["Ferry times"]);
  await becomes(() => badge(page), "1");

  // One for the chat on screen leaves nothing behind, and the other still stays.
  await desk.startThread({ title: "Bike repair", text: "Ready on Friday." });
  await desk.post(hut.thread, { text: "Seven now." });
  await receive();
  await page.getByRole("list", { name: "Conversation" }).getByText("Seven now.").waitFor();
  await becomes(() => shown(page), ["Bike repair", "Ferry times"]);

  // Read on another device, while this one follows the Desk.
  await readElsewhere(ferry.thread);
  await becomes(() => shown(page), ["Bike repair"]);
  expect(new URL(page.url()).href).toBe(`${url}/chat/${hut.thread}`);
});

test("what was read elsewhere is cleared when the person comes back", async () => {
  // A device that was asleep: nothing tells its page what changes.
  const { page, receive } = await device({ live: false });
  const titles = ["Hut trip", "Ferry times", "Bike repair", "Garden plan"];
  const chats: string[] = [];
  for (const title of titles) {
    chats.push((await desk.startThread({ title, text: "There is news." })).thread);
  }
  const [hut = "", ferry = "", bike = ""] = chats;
  await receive();
  await becomes(() => shown(page), titles.toSorted());

  await readElsewhere(hut);
  await Bun.sleep(500);
  expect(await shown(page)).toEqual(titles.toSorted());
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await becomes(() => shown(page), ["Bike repair", "Ferry times", "Garden plan"]);

  await readElsewhere(ferry);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await becomes(() => shown(page), ["Bike repair", "Garden plan"]);

  await readElsewhere(bike);
  await page.reload();
  await becomes(() => shown(page), ["Garden plan"]);
});
