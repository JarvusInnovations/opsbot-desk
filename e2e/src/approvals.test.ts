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
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * The request card and the page of standing approvals, in a browser that the proxy knows as the
 * person's device.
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
/** The card and the pages work alike in both modes, but for what they say the mode is. */
function inBothModes(name: string, tests: (mode: ApprovalsMode) => void) {
  for (const mode of ["separate", "plain"] as const) onDesk(mode, name, tests);
}

const ACTIONS = [
  {
    line: "Deploy the site to production",
    changes: "The new map goes live",
    kind: "deploy.site",
    target: "production",
    show: { text: "bin/deploy production 4f2a91c" },
  },
  { line: "Send the draft to the client", kind: "email.send", target: "client@example.com" },
  { line: "Delete the old archive", kind: "files.delete", target: "archive" },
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
  const page = await desk.page({ viewport });
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.getByRole("region", { name: "Approval request" });
  await card.waitFor();
  return { request, page, card, thread };
}

const answerTo = ({ id }: ApprovalRequest) => desk.app.store.approvalRequest(id).answer;
/** Past the time in which an answer can be taken back. */
const sent = (page: Page) =>
  page.getByText(/^(Approved|Declined).*, \d+:\d\d [ap]m\./).waitFor({ timeout: 20_000 });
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
    const action = { line: "Send the letter", kind: "email.send", target: "a@example.com", show };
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
    await page.waitForTimeout(7000);
    expect(answerTo(request)).toBeNull();
    expect(head()).toBe(before);
    expect(desk.app.store.approvalRecord(request.id)).toBeNull();
  });

  test("closing the page before it is sent writes nothing, and leaving the chat still sends", async () => {
    const first = await asked();
    await first.card.getByRole("button", { name: "Approve all 3" }).click();
    await first.card.getByRole("button", { name: "Undo" }).waitFor();
    await first.page.context().close();
    const second = await asked();
    await second.card.getByRole("button", { name: "No to all" }).click();
    await second.page.getByRole("link", { name: "Back" }).click();
    await second.page.waitForTimeout(7000);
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
    await page.waitForTimeout(7000);
    expect(withdrawnOn(request)).toBeUndefined();
    expect(head()).toBe(before);

    await withdraw.click();
    await card.getByText(/You withdrew this \d+:\d\d [ap]m/).waitFor({ timeout: 20_000 });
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
    await page.waitForTimeout(7000);
    expect(withdrawnOn(request)).toBeUndefined();
  });

  test("a no on a later card shows on the earlier one", async () => {
    const first = await asked(one);
    await first.card.getByRole("button", { name: "Approve" }).click();
    await sent(first.page);
    const second = await asked(one);
    await second.card.getByRole("button", { name: "No", exact: true }).click();
    await first.card.getByText("you said no to the same thing later").waitFor({ timeout: 20_000 });
    expect(withdrawnOn(first.request)).toMatchObject({ declined_on: second.request.id });
  });
});

inBothModes("what the card and the page say", (mode) => {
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

  test("the chat list and the page say that plain mode is on and what it means", async () => {
    const page = await desk.page();
    await page.goto(`${desk.url}/chat`);
    const list = page.getByRole("region", { name: "This Desk" });
    const { means } = APPROVAL_MODES.plain;
    if (mode === "separate") {
      await list.getByText("You can approve things here.").waitFor();
    } else {
      await list.getByText(`Approvals are on, in plain mode. ${means}`).waitFor();
    }
    await list.getByRole("link", { name: "Standing approvals" }).click();
    await page.getByRole("heading", { name: "Standing approvals" }).waitFor();
    const said = page.getByRole("region", { name: "Approvals are on, in plain mode" });
    if (mode === "plain") await said.getByText(means).waitFor();
    expect(await said.count()).toBe(mode === "plain" ? 1 : 0);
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

  test("the card says what a yes is tied to, and points out a target that is not what it seems", async () => {
    const [deploy, mail] = ACTIONS;
    const commit = { fingerprint: "4f2a91c", fingerprint_of: "the commit" };
    const { card } = await asked([
      { ...deploy, show: { text: "bin/deploy production 4f2a91c" } },
      { ...deploy, ...commit },
      { ...mail, target: "client@ex\u0430mple.com" },
    ]);
    await card.getByText(/^Only this exact version: [0-9a-f]{12}…$/).waitFor();
    await card.getByText("Tied to the commit, not the text shown: 4f2a91c").waitFor();
    await card.getByText("Not tied to an exact version").waitFor();
    await card.getByText(/^Look closely: .*U\+0430/).waitFor();
    // Asked without an end time, it has one all the same, and the card says it.
    await card.getByText(/You can answer until .*A yes ends then too/).waitFor();
  });

  test("always for this kind stands on its page with its uses, until it is ended there", async () => {
    const [deploy] = ACTIONS;
    const { request, page, card } = await asked([deploy as object], {}, DESKTOP);
    await card.getByRole("checkbox", { name: "Always for this kind" }).check();
    await card.getByLabel("How long").selectOption("For 30 days");
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    await sent(page);
    const check = () =>
      bot<{ ok: boolean; approval: string; code?: string }>("/approvals/check", {
        kind: "deploy.site",
        target: "production",
      });
    const { ok, approval } = await check();
    expect(ok).toBe(true);
    expect(answerTo(request)?.actions[1]?.standing).toBe(approval);

    const link = card.getByRole("link", { name: "Standing approvals" });
    // Straight to the page, which is inside the installed app's scope.
    expect(await link.getAttribute("href")).toBe("/chat/approvals");
    await link.click();
    await page.getByRole("heading", { name: "deploy.site" }).waitFor();
    await page.getByText("Only on production").waitFor();
    await page.getByText("Not used yet").waitFor();
    const { claim } = await bot<{ claim: string }>("/approvals/claim", {
      kind: "deploy.site",
      target: "production",
    });
    await bot("/approvals/used", { claim, ok: true, outcome: "Deployed 77c1" });
    await page.getByText("Used 1 time").click();
    await page.getByText("Deployed 77c1").waitFor();

    await page.getByRole("button", { name: "End the approval for deploy.site" }).click();
    expect((await check()).ok).toBe(true);
    await page.getByRole("button", { name: "Yes, end it" }).click();
    await page.getByRole("heading", { name: "Ended" }).waitFor();
    expect(await check()).toMatchObject({ ok: false, code: "ended" });
  });
});

onDesk("separate", "a Desk that stops being set apart", () => {
  test("where approvals are off, the open card and the page say why", async () => {
    const { page, card } = await asked();
    Object.assign(desk.proxy, { hostIsPerson: true });
    try {
      await desk.app.approvals.checkSeparation();
      await card.getByText("Approvals are off on this Desk").waitFor();
      expect(await card.getByRole("button").count()).toBe(0);
      await card.getByRole("link", { name: "Why" }).click();
      await page.getByText("takes this whole host for you").waitFor();
    } finally {
      Object.assign(desk.proxy, { hostIsPerson: false });
      await desk.app.approvals.checkSeparation();
    }
    await page.getByText("Approvals are off on this Desk").waitFor({ state: "hidden" });
  });
});
