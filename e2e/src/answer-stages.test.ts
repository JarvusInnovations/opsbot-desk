import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { ApprovalRequest, Message } from "../../server/src/api.ts";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * What the page says of an answer on a card, from the tap until the bot acts on it. The bot is a
 * stand-in that makes the calls the scripts of the loop make.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ approvals: "plain" });
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

async function bot<T>(path: string, body: object, method = "POST"): Promise<T> {
  const reply = await desk.asBot(`/api/bot${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return (await reply.json()) as T;
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`an answer is sent, delivered and read, and gives way to the steps on ${name}`, async () => {
    const { store } = desk.app;
    await bot("/presence", { state: "idle" }, "PUT");
    const { thread } = await desk.startThread({ title: "The map", text: "It is ready." });
    const request = await bot<ApprovalRequest>(`/threads/${thread}/approvals`, {
      why: "The fix is merged and checked.",
      actions: [{ line: "Deploy the site", kind: "deploy.site", target: "production" }],
    });
    // It is below the list on a phone, so the row is looked at on a page of its own.
    const [page, list] = [await desk.page({ viewport }), await desk.page({ viewport })];
    await page.goto(`${desk.url}/chat/${thread}`);
    await list.goto(`${desk.url}/chat`);
    const row = list.locator(`main a[href="/chat/${thread}"]`);
    await row.waitFor();
    const card = page.getByRole("region", { name: "Approval request" });
    const line = card.getByRole("status");
    const shows = async (state: string, words: string, inRow: string) => {
      await line.getByText(words, { exact: true }).waitFor();
      await line.locator(`svg[data-state=${state}][aria-hidden=true]`).waitFor();
      expect(await line.count()).toBe(1);
      await row
        .getByRole("img", { name: inRow, exact: true })
        .locator(`svg[data-state=${state}]`)
        .waitFor();
    };
    const mark = (stage: string) => bot("/stages", { stage, messages: [request.id] });

    await card.getByRole("button", { name: "Approve" }).click();
    await card.getByText("Not sent yet.").waitFor();
    expect(await card.locator("svg[data-state]").count()).toBe(0);
    await line.getByText("Sent", { exact: true }).waitFor({ timeout: 20_000 });
    await shows("sent", "Sent", "1 message sent");
    await mark("delivered");
    await shows("delivered", "Delivered", "1 message delivered");
    const unread = store.threads("sam@example.com").unread;
    await bot("/presence", { state: "working", text: "Reading “The map”" }, "PUT");
    await mark("reading");
    await shows("reading", "Assistant is reading this", "1 message being read");
    // A reload shows where it is.
    await page.reload();
    await shows("reading", "Assistant is reading this", "1 message being read");
    expect(store.threads("sam@example.com").unread).toBe(unread);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(viewport.width);

    const post = (body: object) =>
      bot<Message>(`/threads/${thread}/messages`, { answers: request.message, ...body });
    await post({ step: "Deploying the site" });
    await page.getByText("Deploying the site…", { exact: true }).waitFor();
    await line.waitFor({ state: "detached" });
    await row.getByRole("img", { name: /message/ }).waitFor({ state: "detached" });
    const { claim } = await bot<{ claim: string }>("/approvals/claim", {
      request: request.id,
      action: "1",
    });
    await card.getByText(/Started .*not reported yet/).waitFor();
    await bot("/approvals/used", { claim, ok: true, outcome: "The page answers" });
    await card.getByText(/Done .*: The page answers/).waitFor();
    await post({ text: "The new map is live." });
    await page.getByText("The new map is live.", { exact: true }).waitFor();
    expect(await line.count()).toBe(0);
  });
}

test("each ask of a message says how far its own answer is", async () => {
  await bot("/presence", { state: "idle" }, "PUT");
  const why = "It is open.";
  const posted = await desk.startThread({
    title: "The trip",
    text: "Two things.",
    cards: [
      {
        kind: "ask",
        text: "Which hut?",
        why,
        options: [{ label: "The low one" }, { label: "The high one" }],
      },
      { kind: "ask", text: "What is it called?", why },
    ],
  });
  const ids = posted.cards.map((card) => (card.kind === "ask" ? card.ask.id : ""));
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/${posted.thread}`);
  const first = page.getByRole("region", { name: "Question: Which hut?" });
  const second = page.getByRole("region", { name: "Question: What is it called?" });
  await first.getByRole("button", { name: /The high one/ }).click();
  await first.getByRole("status").getByText("Sent", { exact: true }).waitFor({ timeout: 20_000 });
  await bot("/stages", { stage: "reading", messages: [ids[0]] });
  await first.getByText("Assistant has read this", { exact: true }).waitFor();
  await second.getByRole("textbox").fill("Two Lakes");
  await second.getByRole("button", { name: "Answer in your words" }).click();
  await second.getByRole("status").getByText("Sent", { exact: true }).waitFor({ timeout: 20_000 });
  expect(await first.getByText("Assistant has read this", { exact: true }).count()).toBe(1);
  const post = (body: object) =>
    bot(`/threads/${posted.thread}/messages`, { answers: posted.id, ...body });
  await post({ step: "Booking the high one" });
  await first.getByRole("status").waitFor({ state: "detached" });
  await second.getByText("Sent", { exact: true }).waitFor();
  await bot("/stages", { stage: "reading", messages: [ids[1]] });
  await post({ text: "Booked, under that name." });
  await second.getByRole("status").waitFor({ state: "detached" });
});

// The last one: after a stop a new chat of the bot's must say what it answers.
test("what the bot does about an answer can be stopped, with nothing to fix and resend", async () => {
  const { store } = desk.app;
  const { thread } = await desk.startThread({ title: "The note", text: "It is ready." });
  const request = await bot<ApprovalRequest>(`/threads/${thread}/approvals`, {
    why: "It is written.",
    actions: [{ line: "Send the note", kind: "email.send", target: "client@example.com" }],
  });
  await desk.app.approvals.answer(
    { kind: "person", id: "sam@example.com", name: "Sam Example" },
    request.id,
    { decisions: [{ action: "1", decision: "approved" }] },
  );
  await bot(`/threads/${thread}/messages`, { answers: request.message, step: "Opening the mail" });
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByText(/can post nothing more here/).waitFor();
  expect(await page.getByRole("button", { name: "Fix and resend" }).count()).toBe(0);
  expect(store.messages(thread).messages.at(-1)?.run?.state).toBe("stopped");
});
