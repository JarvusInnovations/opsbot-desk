import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERSON, type RunningDesk, startDesk } from "./desk.ts";

/*
 * The whole way round: a message typed in the page, the loop's own scripts, and back to the page.
 */

setDefaultTimeout(60_000);

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
let desk: RunningDesk;
let bot = "";
beforeAll(async () => {
  desk = await startDesk();
  bot = join(desk.dir, "bot");
  mkdirSync(bot);
  const settings = {
    person: PERSON,
    host: new URL(desk.url).host,
    port: Number(new URL(desk.direct).port),
    data_dir: desk.config.dataDir,
    wake_file: desk.config.wakeFile,
  };
  writeFileSync(
    join(bot, "opsbot.json"),
    JSON.stringify({ name: "examplebot", streams: { desk: settings } }),
  );
});
afterAll(() => desk?.close());

async function run(script: string, ...args: string[]) {
  const child = Bun.spawn([join(SKILL, script), ...args], {
    cwd: bot,
    env: { ...process.env, OPSBOT_ROOT: bot, OPSBOT_DESK_SKILL: SKILL },
    stdout: "pipe",
    stderr: "inherit",
  });
  return { out: await new Response(child.stdout).text(), code: await child.exited };
}
const beat = async () =>
  (await run("templates/heartbeat.d/24-desk")).out
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

test("a message reaches the loop, its steps and answer come back, and stop holds", async () => {
  const page = await desk.page();
  let loads = 0;
  await page.goto(`${desk.url}/chat/list`);
  page.on("load", () => loads++);
  await page.getByLabel("Start a new thread").fill("Is the night train worth it?");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  const said = page.getByRole("list", { name: "Conversation" });
  await said.getByText("Is the night train worth it?").waitFor();

  const wake = JSON.parse((await Bun.file(desk.config.wakeFile ?? "").text()).trim());
  const [item] = await beat();
  expect(item).toMatchObject({ text: "Is the night train worth it?", kind: "dm" });
  expect(item.key).toBe(`desk:${wake.thread}:${wake.message}`);
  const post = (...args: string[]) =>
    run("scripts/opsbot-desk", "post", ...item.reply.split(" "), ...args);

  expect((await post("--step", "Finding night trains")).code).toBe(0);
  await said.getByText("Finding night trains…").waitFor();
  expect((await post("It is, once you count a hotel night.")).code).toBe(0);
  await said.getByText("It is, once you count a hotel night.").waitFor();
  await page.getByRole("button", { name: /^Worked for .* 1 step$/ }).waitFor();

  await page.getByLabel("Write back").fill("Then book it");
  await page.getByLabel("Write back").press("Control+Enter");
  await said.getByText("Then book it").waitFor();
  const next = (await beat()).at(-1);
  const book = (...args: string[]) =>
    run("scripts/opsbot-desk", "post", ...next.reply.split(" "), ...args);
  await book("--step", "Opening the booking page");
  await said.getByText("Opening the booking page…").waitFor();
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("button", { name: "Stopped after 0 steps" }).waitFor();

  const refused = await book("--step", "Paying");
  expect(refused.code).toBe(3);
  expect(refused.out).toContain("code: STOPPED");
  await page.getByText(/has seen that you stopped it/).waitFor();
  expect(await said.getByText("Paying").count()).toBe(0);
  await page.getByRole("button", { name: "Fix and resend" }).waitFor();
  expect(loads).toBe(0);
});
