import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ApprovalRequest, Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";
import { startedByBot } from "../../server/test/helpers.ts";

/*
 * Pictures of the approval request card, light and dark.
 *   bun src/shots-approvals.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-approvals.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ approvals: "separate" });
const { store, approvals } = desk.app;
const sam = { kind: "person", id: PERSON, name: "Sam Example" } as const;

const draft = await desk.file("note-to-the-client.md", "Dear client,\n\nthe new map is ready.\n");
const ACTIONS = [
  {
    line: "Deploy the site to production",
    changes: "The new map goes live for everyone",
    show: { text: "bin/deploy production 4f2a91c" },
  },
  {
    line: "Send this note to client@example.com",
    changes: "They learn that it is live",
  },
  {
    line: "Restart the map’s server",
    fingerprint: "4f2a91c",
    fingerprint_of: "the commit",
    show: { text: "bin/restart map-server" },
  },
  {
    line: "Delete last year’s archive",
    changes: "Frees 40 GB. It cannot be brought back",
  },
];

const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

function ask(title: string, actions: object[], ends = later(3)): ApprovalRequest {
  const { thread } = startedByBot(store, title, {
    text: "The fix is merged. Here is what is left, and it needs you.",
  });
  return store.requestApproval(
    thread,
    {},
    {
      why: "The fix is merged and all checks passed, so it can go out today.",
      waits: "the client’s own test on Thursday",
      ends,
      actions: actions.map((action, i) => ({ ...action, id: String(i + 1) })) as never,
    },
  ).request;
}

try {
  const mail = { ...ACTIONS[1], show: { file: draft } };
  const open = ask("The new map", [ACTIONS[0] as object, mail, ACTIONS[3] as object], later(2));
  const labels = ask("The server", [
    ACTIONS[2] as object,
    { ...ACTIONS[1], line: "Send this note to client@ex\u0430mple.com" },
  ]);
  const one = ask("One small thing", [ACTIONS[0] as object]);
  const done = ask(
    "The map, last week",
    [0, 1, 3].map((i) => ACTIONS[i] as object),
  );
  await approvals.answer(sam, done.id, {
    words: "Keep the archive until spring.",
    decisions: [
      { action: "1", decision: "approved" },
      { action: "2", decision: "approved" },
      { action: "3", decision: "declined" },
    ],
  });
  const take = async (question: Parameters<typeof approvals.claim>[0]) => {
    const claimed = await approvals.claim(question);
    if (!claimed.ok) throw new Error(claimed.reason);
    return claimed.claim;
  };
  const sent = await take({ request: done.id, action: "2" });
  await approvals.used({ claim: sent, ok: true, outcome: "Sent, no bounce" });
  const deployed = await take({
    request: done.id,
    action: "1",
    fingerprint: done.actions[0]?.fingerprint,
  });
  await approvals.used({
    claim: deployed,
    ok: false,
    outcome: "The build broke, nothing went out",
  });
  const hidden = ask("A script from a mail", [
    { ...(ACTIONS[2] as object), show: { text: "bin/restart \u202erevres-pam" } },
  ]);
  const yes = ask("The note", [ACTIONS[1] as object, ACTIONS[0] as object]);
  await approvals.answer(sam, yes.id, {
    decisions: [
      { action: "1", decision: "approved" },
      { action: "2", decision: "approved" },
    ],
  });
  await approvals.withdraw(sam, yes.id, "2");
  store.setPresence({ state: "idle" });

  for (const dark of [false, true]) {
    for (const [size, viewport] of [
      ["390x844", PHONE],
      ["1440x900", DESKTOP],
    ] as const) {
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      const card = page.getByRole("region", { name: "Approval request" });
      const go = async ({ thread }: Pick<Message, "thread">) => {
        await page.goto(`${desk.url}/chat/${thread}`);
        await card.waitFor();
      };
      await go(open);
      await shot("card-open-end");
      await card.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await shot("card-open-start");
      await card.getByRole("checkbox", { name: /Deploy the site/ }).check();
      await card.getByText("See exactly what").click();
      await card.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await shot("card-choosing");
      await card.getByRole("button", { name: "Approve 1 of 3" }).click();
      await card.getByRole("button", { name: "Undo" }).scrollIntoViewIfNeeded();
      await shot("card-undo");
      await card.getByRole("button", { name: "Undo" }).click();
      await go(labels);
      await card.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await shot("card-labels");
      await go(one);
      await shot("card-single");
      await go(hidden);
      await shot("card-hidden-characters");
      await go(yes);
      await card.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await shot("card-can-withdraw");
      await card.getByRole("button", { name: /^Withdraw/ }).click();
      await card.getByRole("button", { name: "Undo" }).scrollIntoViewIfNeeded();
      await shot("card-withdrawing");
      await card.getByRole("button", { name: "Undo" }).click();
      await go(done);
      await shot("card-answered");
      await page.clock.setFixedTime(new Date(new Date(open.ends).getFullYear() - 1, 11, 30));
      await go(one);
      await shot("card-ends-next-year");
      await page.clock.setFixedTime(new Date());
      await page.goto(`${desk.url}/chat/list`);
      await page.getByText("You can approve things here.").scrollIntoViewIfNeeded();
      await shot("chat-list");
      Object.assign(desk.proxy, { hostIsPerson: true });
      await approvals.checkSeparation();
      await page.goto(`${desk.url}/chat/list`);
      await page.getByText("Why", { exact: true }).click();
      await page.getByText("takes this whole host").scrollIntoViewIfNeeded();
      await shot("off-chat-list");
      await go(open);
      await card.getByText("Why", { exact: true }).click();
      await card.getByText("takes this whole host").scrollIntoViewIfNeeded();
      await shot("off-card");
      Object.assign(desk.proxy, { hostIsPerson: false });
      await approvals.checkSeparation();
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
