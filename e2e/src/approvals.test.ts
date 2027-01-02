import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { Page } from "playwright";
import { APPROVAL_MODES, type ApprovalRequest, type ApprovalsMode } from "../../server/src/api.ts";
import { DESKTOP, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";

/*
 * The request card, in a browser that the proxy knows as the person's device.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
/** These tests on a Desk of its own. */
function onDesk(mode: ApprovalsMode, name: string, tests: (mode: ApprovalsMode) => void) {
  describe(`${name}, ${mode}`, () => {
    beforeAll(async () => {
      desk = await startDesk({ approvals: mode });
    });
    afterEach(() => desk?.closePages());
    afterAll(() => desk?.close());
    tests(mode);
  });
}
/** The card works alike in both modes, but for what they say the mode is. */
function inBothModes(name: string, tests: (mode: ApprovalsMode) => void) {
  for (const mode of ["separate", "plain"] as const) onDesk(mode, name, tests);
}

const ACTIONS = [
  {
    line: "Deploy the site to production",
    changes: "The new map goes live",
    show: { text: "bin/deploy production 4f2a91c" },
  },
  { line: "Send the draft to client@example.com" },
  { line: "Delete the old archive" },
];

async function bot<T>(path: string, body: object): Promise<T> {
  const reply = await desk.asBot(`/api/bot${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return (await reply.json()) as T;
}

/** A chat of its own with a request for these actions, on a page. */
async function asked(actions: object[] = ACTIONS, extra: object = {}, viewport = PHONE) {
  const { thread } = await desk.startThread({ title: "The map", text: "It is ready." });
  const path = `/threads/${thread}/approvals`;
  const request = await bot<ApprovalRequest>(path, {
    why: "The fix is merged and checked.",
    actions,
    ...extra,
  });
  const page = await desk.page({ viewport, clock: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.getByRole("region", { name: "Approval request" });
  await card.waitFor();
  return { request, page, card, thread };
}

const answerTo = ({ id }: ApprovalRequest) => desk.app.store.approvalRequest(id).answer;
/** Past the time in which an answer can be taken back. */
async function sent(page: Page) {
  await sendNow(page);
  await page.getByText(/^(Approved|Declined).*, \d+:\d\d [ap]m\./).waitFor();
}
const head = () =>
  Bun.spawnSync(["git", "-C", desk.config.approvals.repo ?? "", "rev-parse", "desk"])
    .stdout.toString()
    .trim();

inBothModes("the request card", () => {
  for (const [name, viewport] of [
    ["a phone", PHONE],
    ["a desktop", DESKTOP],
  ] as const) {
    test(`some actions are approved and the rest declined on ${name}`, async () => {
      const { request, page, card } = await asked(ACTIONS, {}, viewport);
      await card.getByText("See exactly what").click();
      await card.getByText("bin/deploy production 4f2a91c").waitFor();
      await card.getByRole("checkbox", { name: /Deploy the site/ }).check();
      await card.getByRole("checkbox", { name: /Send the draft/ }).check();
      await card.getByRole("button", { name: "Approve 2 of 3" }).click();
      await card.getByText("Approved 2, declined 1.").waitFor();
      expect(answerTo(request)).toBeNull();
      await sent(page);
      expect(answerTo(request)?.actions).toEqual({
        1: { decision: "approved" },
        2: { decision: "approved" },
        3: { decision: "declined" },
      });
      // What the bot reports shows on the card by itself.
      const fingerprint = request.actions[0]?.fingerprint;
      const question = { request: request.id, action: "1", fingerprint };
      const { claim } = await bot<{ claim: string }>("/approvals/claim", question);
      await card.getByText(/Started .*not reported yet/).waitFor();
      await bot("/approvals/used", { claim, ok: true, outcome: "The page answers" });
      await card.getByText(/Done .*: The page answers/).waitFor();
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide).toBeLessThanOrEqual(viewport.width);
    });
  }

  test("an HTML file it is about is saved as it is, and not shown as a page", async () => {
    const html = "<p>Pay 5</p><p hidden>Pay 5000</p>";
    const show = { file: await desk.file("letter.html", html) };
    const action = { line: "Send the letter", show };
    const { page, card } = await asked([action]);
    const saving = page.waitForEvent("download");
    await card.getByRole("link", { name: "letter.html" }).click();
    // Only its start: the browser saves it without the header that stands for the person's device.
    expect((await saving).suggestedFilename()).toBe("letter.html");
    expect(await page.getByRole("dialog").count()).toBe(0);
  });

  test("undo writes nothing, and gives the choices back", async () => {
    const { request, page, card } = await asked();
    const before = head();
    await card.getByRole("checkbox", { name: /Send the draft/ }).check();
    await card.getByRole("button", { name: "Add a few words" }).click();
    await card.getByRole("textbox").fill("Only the mail");
    await card.getByRole("button", { name: "Approve 1 of 3" }).click();
    await card.getByRole("button", { name: "Undo" }).click();
    await card.getByRole("button", { name: "Approve 1 of 3" }).waitFor();
    expect(await card.getByRole("textbox").inputValue()).toBe("Only the mail");
    // Longer than the answer would have been held.
    expect(await passUndo(page)).toEqual([]);
    expect(answerTo(request)).toBeNull();
    expect(head()).toBe(before);
    expect(desk.app.store.approvalRecord(request.id)).toBeNull();
  });

  test("closing the page before it is sent writes nothing, and leaving the thread still sends", async () => {
    const first = await asked();
    await first.card.getByRole("button", { name: "Approve all 3" }).click();
    await first.card.getByRole("button", { name: "Undo" }).waitFor();
    await first.page.context().close();
    const second = await asked();
    await second.card.getByRole("button", { name: "No to all" }).click();
    await second.page.getByRole("link", { name: "Back" }).click();
    await second.page.getByLabel("Start a new thread").waitFor();
    const answer = second.page.waitForResponse(/\/api\/approvals\/.*\/answer$/);
    await passUndo(second.page);
    await answer;
    expect(answerTo(second.request)?.actions[1]).toEqual({ decision: "declined" });
    expect(answerTo(first.request)).toBeNull();
  });

  test("writing “yes, go ahead” leaves the card as it was", async () => {
    const { request, page, card } = await asked();
    await page.getByLabel("Write back").fill("yes, go ahead");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("yes, go ahead").last().waitFor();
    await card.getByRole("button", { name: "Approve all 3" }).waitFor();
    expect(answerTo(request)).toBeNull();
  });
});

inBothModes("taking a yes back", () => {
  const one = [ACTIONS[1] as object];
  const withdrawnOn = (request: ApprovalRequest) => answerTo(request)?.actions[1]?.withdrawn;

  test("an unused yes is withdrawn on its card, with time to undo", async () => {
    const { request, page, card } = await asked(one);
    await card.getByRole("button", { name: "Approve" }).click();
    await sent(page);
    const before = head();
    const withdraw = card.getByRole("button", { name: "Withdraw the approval: Send the draft" });
    await withdraw.click();
    await card.getByText("Not sent yet, so your yes still counts.").waitFor();
    await card.getByRole("button", { name: "Undo" }).click();
    await withdraw.waitFor();
    expect(await passUndo(page)).toEqual([]);
    expect(withdrawnOn(request)).toBeUndefined();
    expect(head()).toBe(before);

    await withdraw.click();
    await sendNow(page);
    await card.getByText(/You withdrew this \d+:\d\d [ap]m/).waitFor();
    expect(withdrawnOn(request)).toEqual({ at: expect.any(String) });
    expect(await withdraw.count()).toBe(0);
    expect(await card.getByText(/Good until/).count()).toBe(0);
    const question = { request: request.id, action: "1" };
    expect(await bot<object>("/approvals/claim", question)).toMatchObject({ code: "withdrawn" });
  });

  test("one the bot used meanwhile says so, and offers it no more", async () => {
    const { request, page, card } = await asked(one);
    await card.getByRole("button", { name: "Approve" }).click();
    await sent(page);
    await card.getByRole("button", { name: /^Withdraw/ }).click();
    await card.getByRole("button", { name: "Undo" }).waitFor();
    await bot("/approvals/claim", { request: request.id, action: "1" });
    await card.getByText(/Started .*not reported yet/).waitFor();
    expect(await card.getByRole("button", { name: /^Withdraw/ }).count()).toBe(0);
    // It is sent all the same, and refused.
    const refused = page.waitForResponse(/\/api\/approvals\/.*\/withdraw$/);
    await passUndo(page);
    expect((await refused).ok()).toBe(false);
    expect(withdrawnOn(request)).toBeUndefined();
  });

  test("a no on a later card leaves the earlier one as it was", async () => {
    const first = await asked(one);
    await first.card.getByRole("button", { name: "Approve" }).click();
    await sent(first.page);
    const second = await asked(one);
    await second.card.getByRole("button", { name: "No", exact: true }).click();
    await sent(second.page);
    expect(withdrawnOn(first.request)).toBeUndefined();
    await first.card.getByRole("button", { name: /^Withdraw/ }).waitFor();
  });
});

inBothModes("what the card says", (mode) => {
  test("the card has a quiet word for the mode, and what it means is one tap away", async () => {
    const { mark, means } = APPROVAL_MODES[mode];
    const { page, card } = await asked([ACTIONS[1] as object]);
    const meaning = card.getByText(means);
    expect(await meaning.isVisible()).toBe(false);
    await card.getByText(mark, { exact: true }).click();
    await meaning.waitFor();
    // It stays once the card is answered.
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    await sent(page);
    await card.getByText(mark, { exact: true }).waitFor();
  });

  test("the thread list says that plain mode is on and what it means", async () => {
    const page = await desk.page();
    await page.goto(`${desk.url}/chat/list`);
    const list = page.getByRole("region", { name: "This Desk" });
    const { means } = APPROVAL_MODES.plain;
    if (mode === "separate") {
      await list.getByText("You can approve things here.").waitFor();
    } else {
      await list.getByText(`Approvals are on, in plain mode. ${means}`).waitFor();
    }
    expect(await list.getByRole("link").count()).toBe(0);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(PHONE.width);
  });

  test("hidden characters in what is shown are pointed out before it is opened", async () => {
    const [deploy] = ACTIONS;
    const { card } = await asked([
      { ...deploy, show: { text: "rm \u202egpj.x" } },
      deploy as object,
    ]);
    expect(await card.getByText(/characters that cannot be seen/).count()).toBe(1);
    await card.getByText(/characters that cannot be seen/).waitFor();
    expect(await card.getByText("gpj.x").isVisible()).toBe(false);
  });

  test("an end in another year shows the year", async () => {
    const ends = new Date(Date.now() + 29 * 86_400_000);
    const { page, card } = await asked([ACTIONS[1] as object], { ends: ends.toISOString() });
    // The page's own clock, set so that the end is in the year after.
    await page.clock.setFixedTime(new Date(ends.getFullYear() - 1, 11, 20));
    await page.reload();
    await card.getByText(new RegExp(`You can answer until .*, ${ends.getFullYear()}, `)).waitFor();
  });

  test("the card says what a yes is tied to, and points out an address that is not what it seems", async () => {
    const [deploy] = ACTIONS;
    const commit = { fingerprint: "4f2a91c", fingerprint_of: "the commit" };
    const { card } = await asked([
      { ...deploy, show: { text: "bin/deploy production 4f2a91c" } },
      { ...deploy, ...commit },
      { line: "Send the draft to client@ex\u0430mple.com" },
    ]);
    await card.getByText(/^Only this exact version: [0-9a-f]{12}…$/).waitFor();
    await card.getByText("Tied to the commit, not the text shown: 4f2a91c").waitFor();
    await card.getByText("Not tied to an exact version").waitFor();
    await card.getByText(/^Look closely: .*U\+0430/).waitFor();
    // Asked without an end time, it has one all the same, and the card says it.
    await card.getByText(/You can answer until .*A yes ends then too/).waitFor();
  });

  test("an action can be approved once and no further, and the card has no kinds", async () => {
    // As a bot with an older skill asks.
    const old = { kind: "deploy.site", target: "the-old-target" };
    const { request, page, card } = await asked([{ ...ACTIONS[0], ...old }]);
    const nothingMore = async () => {
      expect(await card.getByRole("checkbox").count()).toBe(0);
      expect(await card.getByRole("combobox").count()).toBe(0);
      expect(await card.getByRole("link").count()).toBe(0);
      expect(await card.textContent()).not.toMatch(/always|standing|deploy\.site|the-old-target/i);
    };
    await nothingMore();
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    await sent(page);
    await nothingMore();
    expect(answerTo(request)?.actions).toEqual({ 1: { decision: "approved" } });
  });
});

onDesk("separate", "a Desk that stops being set apart", () => {
  test("where approvals are off, the open card and the thread list say why", async () => {
    const { page, card } = await asked();
    Object.assign(desk.proxy, { hostIsPerson: true });
    try {
      await desk.app.approvals.checkSeparation();
      await card.getByText("Approvals are off on this Desk").waitFor();
      expect(await card.getByRole("button").count()).toBe(0);
      await card.getByText("Why", { exact: true }).click();
      await card.getByText("takes this whole host for you").waitFor();
      await page.goto(`${desk.url}/chat/list`);
      const list = page.getByRole("region", { name: "This Desk" });
      await list.getByText("Why", { exact: true }).click();
      await list.getByText("takes this whole host for you").waitFor();
    } finally {
      Object.assign(desk.proxy, { hostIsPerson: false });
      await desk.app.approvals.checkSeparation();
    }
    await page.getByText("Approvals are off on this Desk").waitFor({ state: "hidden" });
  });
});
