import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* What a tap on an attachment does, in a tab of the browser and in the installed app. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(async () => {
  desk.phone.losesWhoAsked = false;
  await desk?.closePages();
});
afterAll(() => desk?.close());

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const NOTES = `# Night trains

The **sleeper** leaves at 9:10 pm. See [the fares](https://a.example/fares).

<img src="x" onerror="document.title='ran'"><script>document.title = "ran"</script>

${"A long line about the journey, and what to pack for it. ".repeat(40)}

The very end.`;

/** A chat where the bot posted these files, open on the page. */
async function chatWith(page: Page, files: Record<string, string | Buffer<ArrayBuffer>>) {
  const ids: string[] = [];
  for (const [name, body] of Object.entries(files)) ids.push(await desk.file(name, body));
  const { thread } = await desk.startThread({ title: "Files", text: "Here it is.", files: ids });
  await page.goto(`${desk.url}/chat`);
  await page.getByRole("link", { name: /Files/ }).first().click();
  await page.waitForURL(`**/chat/${thread}`);
  await page.getByText("Here it is.").last().waitFor();
  return { ids, thread };
}
const sheet = (page: Page) => page.getByRole("dialog");
/** Closed, and the address says so too. */
async function closed(page: Page) {
  await page.waitForURL((url) => !url.searchParams.has("file"));
  await page.locator("dialog").waitFor({ state: "detached" });
}

// An ordinary tab, and a phone that hands each new window over without saying who asked.
test.each([false, true])(
  "a tapped Markdown file is read on the page, and closes (handed over: %p)",
  async (losesWhoAsked) => {
    desk.phone.losesWhoAsked = losesWhoAsked;
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await desk.page({ viewport });
      const { thread } = await chatWith(page, { "notes.md": NOTES });
      const link = page.getByRole("link", { name: /notes\.md/ });
      await link.click();
      await sheet(page).getByRole("heading", { name: "notes.md" }).waitFor();
      await sheet(page).getByText("sleeper", { exact: true }).waitFor();
      expect(await sheet(page).locator("strong").textContent()).toBe("sleeper");
      const fares = sheet(page).getByRole("link", { name: "the fares" });
      expect(await fares.getAttribute("rel")).toBe("noopener noreferrer");
      expect(await fares.getAttribute("target")).toBe("_blank");
      // HTML in the file is only words.
      await sheet(page).getByText('<script>document.title = "ran"</script>').waitFor();
      expect(await sheet(page).locator("img, script").count()).toBe(0);
      expect(await page.title()).not.toBe("ran");
      // No other window was needed.
      expect(page.context().pages()).toHaveLength(1);

      const region = sheet(page).getByRole("region");
      const fit = await region.evaluate((box) => ({
        sideways: box.scrollWidth > box.clientWidth,
        scrolls: box.scrollHeight > box.clientHeight,
        letters: Number.parseFloat(getComputedStyle(box).fontSize),
      }));
      expect(fit.sideways).toBe(false);
      expect(fit.letters).toBeGreaterThanOrEqual(16);
      if (viewport === PHONE) {
        expect(fit.scrolls).toBe(true);
        expect((await sheet(page).boundingBox())?.width).toBe(PHONE.width);
      }
      await sheet(page).getByText("The very end.").scrollIntoViewIfNeeded();
      for (const control of [
        sheet(page).getByRole("button", { name: "Close file" }),
        sheet(page).getByRole("link", { name: "Download" }),
      ]) {
        const box = await control.boundingBox();
        expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
        expect(box?.y).toBeGreaterThanOrEqual(0);
      }
      if (process.env.DESK_E2E_SHOT) {
        await region.evaluate((box) => box.scrollTo(0, 0));
        await page.screenshot({ path: `${process.env.DESK_E2E_SHOT}-${viewport.width}.png` });
      }

      const saving = page.waitForEvent("download");
      await sheet(page).getByRole("link", { name: "Download" }).click();
      const saved = await saving;
      expect(saved.suggestedFilename()).toBe("notes.md");
      expect(await Bun.file(await saved.path()).text()).toBe(NOTES);

      await sheet(page).getByRole("button", { name: "Close file" }).click();
      await closed(page);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/chat/${thread}`);
      // The phone's own Back closes it too, and a reload keeps it open.
      await link.click();
      await sheet(page).getByText("The very end.").waitFor();
      await page.reload();
      await sheet(page).getByText("The very end.").waitFor();
      await page.goBack();
      await closed(page);
      await link.click();
      await sheet(page).getByText("The very end.").waitFor();
      await page.keyboard.press("Escape");
      await closed(page);
      await link.waitFor();
      expect(new URL(page.url()).pathname).toBe(`/chat/${thread}`);
      await page.goBack();
      await page.waitForURL(/\/chat$/);
    }
  },
);

test("plain text is shown as typed, and a file that did not load says so", async () => {
  const page = await desk.page();
  const { ids } = await chatWith(page, { "run.log": "**not bold**\n  two spaces" });
  await page.route("**/api/attachments/*", (route) => route.abort());
  await page.getByRole("link", { name: /run\.log/ }).click();
  await sheet(page)
    .getByRole("alert")
    .getByText(/did not answer/)
    .waitFor();
  await page.unroute("**/api/attachments/*");
  // An address that was typed or kept opens it as well, and closes to the chat.
  const fresh = await page.context().newPage();
  await fresh.goto(page.url());
  await sheet(fresh).getByText("**not bold**").waitFor();
  expect(await sheet(fresh).locator("pre").textContent()).toBe("**not bold**\n  two spaces");
  await sheet(fresh).getByRole("button", { name: "Close file" }).click();
  await closed(fresh);
  expect(fresh.url()).not.toContain(ids[0] ?? "");
});

test.each([false, true])(
  "a tapped picture opens in a tab of its own (handed over: %p)",
  async (losesWhoAsked) => {
    desk.phone.losesWhoAsked = losesWhoAsked;
    const page = await desk.page();
    const { ids } = await chatWith(page, { "hut.png": PNG });
    const opening = page.context().waitForEvent("page");
    await page.getByRole("link", { name: "hut.png" }).click();
    const tab = await opening;
    await tab.waitForURL(`**/api/attachments/${ids[0]}`);
    await tab.waitForLoadState();
    expect(await tab.evaluate(() => document.contentType)).toBe("image/png");
    expect(await tab.evaluate(() => window.opener)).toBeNull();
  },
);

test.each([
  ["plan.pdf", "%PDF-1.7 plan"],
  ["page.html", "<script>alert(1)</script>"],
  ["long.txt", "a".repeat(1024 * 1024 + 1)],
])("%s is saved and opens nothing", async (name, body) => {
  desk.phone.losesWhoAsked = true;
  const page = await desk.page();
  await chatWith(page, { [name]: body });
  const at = page.url();
  const saving = page.waitForEvent("download");
  await page.getByRole("link", { name }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe(name);
  expect(await Bun.file(await saved.path()).text()).toBe(body);
  expect(page.url()).toBe(at);
  expect(page.context().pages()).toHaveLength(1);
});

test("an attachment's address opens in the same tab, in a new one, typed, and from elsewhere", async () => {
  const page = await desk.page();
  const { ids } = await chatWith(page, { "notes.md": NOTES });
  const address = `${desk.url}/api/attachments/${ids[0]}`;
  const sent: string[] = [];
  page.context().on("response", async (reply) => {
    if (reply.url() !== address) return;
    const headers = await reply.request().allHeaders();
    sent.push(`${headers["sec-fetch-site"]} ${reply.status()}`);
  });
  const follow = async (from: Page, target: string) => {
    await from.evaluate(
      ([href, where]) => {
        const link = Object.assign(document.createElement("a"), { href, target: where });
        link.rel = "noopener";
        link.textContent = "the file";
        document.body.replaceChildren(link);
      },
      [address, target] as const,
    );
    const opening = target ? from.context().waitForEvent("page") : null;
    await from.getByRole("link", { name: "the file" }).click();
    const tab = (await opening) ?? from;
    await tab.waitForURL(address);
    await tab.getByText("The very end.").waitFor();
    return tab;
  };
  // Each from a page of its own, so no answer comes out of the browser's store.
  await follow(page, "_blank");
  await follow(page, "");
  const typed = await (await desk.page()).context().newPage();
  const reply = await typed.goto(address);
  expect([reply?.status(), (await reply?.request().allHeaders())?.["sec-fetch-site"]]).toEqual([
    200,
    "none",
  ]);

  const other = await desk.page();
  await other
    .context()
    .route("https://other.example/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>Another site</p>" }),
    );
  await other.goto("https://other.example/");
  // It may lead there, and it may not read it.
  const read = await other.evaluate(
    (url) =>
      fetch(url).then(
        () => "read",
        () => "refused",
      ),
    address,
  );
  expect(read).toBe("refused");
  const tab = await follow(other, "_blank");
  // What opened is in an origin of its own, where nothing of the Desk can be reached.
  expect(await tab.evaluate(() => self.origin)).toBe("null");
  expect(sent[0]).toBe("same-origin 200");
});
