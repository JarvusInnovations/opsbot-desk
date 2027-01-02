import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, type RunningDesk, startDesk } from "./desk.ts";

/*
 * The pull request of a worker, on its card without a message. GitHub is a stand-in on this machine.
 */

setDefaultTimeout(60_000);

const { github, stop } = fakeGitHub();
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
    githubApi: github.api,
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  stop();
});

const say = (text: string) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });

/** The thread in a page that hears of changes, and what is under the person's message. */
async function opened(thread: string, message: string, viewport?: typeof DESKTOP) {
  const page = await desk.page(viewport ? { viewport } : {});
  const live = page.waitForResponse((reply) => reply.url().includes("/api/live"));
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.locator(`#m-${message}`).waitFor();
  await live;
  return { page, card: page.locator(`#m-${message} + li`) };
}

test("a worker's card gains the pull request its report names, without a message", async () => {
  const { store, work, references } = desk.app;
  github.pulls.set("example/trail#12", { title: "Night colors", statuses: "success" });
  const { thread, message } = say("Show the trail at night");
  const { page, card } = await opened(thread, message.id);
  const ref = "agent-report";
  store.startWork(thread, { ref, label: "Builder: night colors", message: message.id });
  await card.getByText(/^Running, started/).waitFor();
  expect(await card.getByRole("link").count()).toBe(0);

  const said = store.messages(thread).messages.length;
  const item = { repo: "example/trail", number: 12, type: "pr" } as const;
  work.event({ ref, at: new Date().toISOString(), seen: "reported", references: [item] });
  await card.getByText(/finished in/).waitFor();
  const pull = card.getByRole("link", {
    name: /^Night colors\. TRAIL PR#12, Open, Checks passing/,
  });
  await pull.waitFor();
  expect(await pull.getAttribute("href")).toBe("https://github.com/example/trail/pull/12");
  expect(store.messages(thread).messages).toHaveLength(said);
  expect(store.thread(thread, PERSON).unread).toBe(0);

  // It follows how the pull request stands, as the card of a message does.
  github.pulls.set("example/trail#12", { title: "Night colors", state: "closed", merged: true });
  const { id } = store.references.find(item) ?? { id: "" };
  await references.readNow(id);
  await card.getByRole("link", { name: /^Night colors\. TRAIL PR#12, Merged/ }).waitFor();
  await page.reload();
  await card.getByRole("link", { name: /Merged/ }).waitFor();
});

test("one from its branch is in the drawer, and the row leads to it on the card", async () => {
  const { store, branches, references } = desk.app;
  const { thread, message } = say("Add a legend");
  const { page, card } = await opened(thread, message.id, DESKTOP);
  store.startWork(thread, {
    ref: "agent-branch",
    label: "Builder: the legend",
    message: message.id,
    on: { repo: "example/trail", branch: "feat/legend" },
  });
  await card.getByText(/^Running, started/).waitFor();
  github.pulls.set("example/trail#13", { title: "A legend", head: "feat/legend", draft: true });
  // The Desk looked for it by now, and would again within a minute. The end makes it look at once.
  await branches.look();
  desk.app.work.end("agent-branch", "finished", "ready for your review");
  for (let i = 0; i < 100 && !store.references.ofThread(thread).length; i++) await Bun.sleep(50);
  await references.look();
  await card.getByRole("link", { name: /^A legend\. TRAIL PR#13, Draft/ }).waitFor();

  await page.getByRole("button", { name: "Open items: 1", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "Open items" });
  await drawer.getByRole("button", { name: /^Pull request, TRAIL PR#13: A legend/ }).click();
  const place = card.locator("div[id^=c-].outline-ink");
  await place.waitFor();
  expect(await place.innerText()).toContain("TRAIL PR#13");
  expect(await place.innerText()).not.toContain("Builder");
});
