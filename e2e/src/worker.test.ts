import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type RunningDesk, startDesk } from "./desk.ts";

/*
 * The device's half of a push: what the page's worker does with one that arrives. The browser the
 * tests run in shows no notifications, so what the worker asks it to show is written down instead.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterAll(() => desk?.close());

interface Worker {
  asked: { title: string; silent: boolean }[];
  registration: { showNotification: (title: string, options: { silent: boolean }) => unknown };
  clients: { matchAll: () => Promise<object[]> };
}

test("a push makes itself known, unless its chat is being looked at", async () => {
  const chat = await desk.startThread({ title: "Hut trip", text: "Eight beds left." });
  const path = `/chat/${chat.thread}`;
  // A browser runs a worker only on a secure page, and takes localhost for one.
  const url = desk.url.replace("127.0.0.1", "localhost");
  const page = await desk.page();
  const cdp = await page.context().newCDPSession(page);
  let registrationId = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    registrationId = registrations.at(-1)?.registrationId ?? registrationId;
  });
  await cdp.send("ServiceWorker.enable");
  const starting = page.context().waitForEvent("serviceworker");
  await page.goto(`${url}/chat/list`);
  const worker = await starting;
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  await worker.evaluate(() => {
    const self = globalThis as unknown as Worker;
    self.asked = [];
    self.registration.showNotification = (title, { silent }) => self.asked.push({ title, silent });
  });
  const arrives = async () => {
    const data = JSON.stringify({ title: "Hut trip", body: "Eight beds left.", path, tag: "t" });
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: url, registrationId, data });
    for (let i = 0; i < 100; i++) {
      const asked = await worker.evaluate(() => (globalThis as unknown as Worker).asked.splice(0));
      if (asked.length) return asked;
      await Bun.sleep(50);
    }
    return [];
  };
  // The Desk is open on its list.
  expect(await arrives()).toEqual([{ title: "Hut trip", silent: false }]);
  await page.goto(url + path);
  await page.getByRole("list", { name: "Conversation" }).getByText("Eight beds left.").waitFor();
  expect(await arrives()).toEqual([{ title: "Hut trip", silent: true }]);
  // That chat is open in a tab the person has left.
  await worker.evaluate((address) => {
    (globalThis as unknown as Worker).clients.matchAll = async () => [
      { url: address, visibilityState: "hidden", focused: false },
    ];
  }, url + path);
  expect(await arrives()).toEqual([{ title: "Hut trip", silent: false }]);
});
