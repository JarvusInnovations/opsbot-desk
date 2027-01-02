import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE } from "../src/store/store.ts";
import { apartEnv } from "./apart.ts";
import { BotRepository, deskOn } from "./bot-repository.ts";
import {
  TestDesk,
  cleanUp,
  sendKey,
  tempDir,
  testConfig,
  withoutActs,
  withoutWorkReferences,
} from "./helpers.ts";
import { BODY, DAY, LAPTOP, padDesk } from "./pad-desk.ts";

/*
 * A Desk that names no remote and keeps pads in the bot's own checkout, which goes with the next release,
 * and its way to a clone of the server's own. All else about pads is tested there too: see IS_OLD.
 */

const FILE = "desk/pads:pads/days/2027/03/2027-03-14.md";
type Desk = Awaited<ReturnType<typeof deskOn>>;
const padsOf = async (desk: TestDesk) => (await desk.person("GET", "/api/me")).json().pads;
const bodyOf = async (desk: TestDesk) =>
  (await desk.person("GET", `/api/pads/${DAY}`)).json().pad?.body;
const add = (desk: TestDesk, text: string) =>
  desk.bot("POST", `/api/bot/pads/${DAY}/lines`, { lines: [{ text }] });
async function until(holds: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 400 && !(await holds()); i += 1) await Bun.sleep(10);
  expect(await holds()).toBe(true);
}

test("a Desk that is updated with its settings as they were keeps its pads, and what waited", async () => {
  const before = await padDesk({ isOld: true });
  const { bot, desk } = before;
  await before.write(DAY, BODY);
  // The person is typing, so this waits, and the server ends.
  expect((await add(desk, "The stove is fine")).json().waits_for).not.toBeNull();
  const { config } = desk.app;
  await desk.app.close();
  // As the server before this one left its store.
  const old = new Database(join(config.dataDir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  old.run(
    `PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE record_acts"))}`,
  );
  old.close();
  const side = () => [
    bot.git("rev-parse", "HEAD"),
    bot.git("status", "--porcelain"),
    readFileSync(join(bot.checkout, ".git/index")).toString("hex"),
    bot.remote("for-each-ref"),
  ];
  const was = side();

  const now = await TestDesk.start(config);
  expect(await padsOf(now)).toMatchObject({ on: true, why: null, in_checkout: true });
  await until(async () => (await bodyOf(now)) === `${BODY}\n- The stove is fine ^bot`);
  const url = `/api/pads/${DAY}`;
  await now.person("POST", `${url}/lock`, { device: LAPTOP });
  const { pad } = (await now.person("GET", url)).json();
  const typed = `${pad.body}\n- More`;
  const saved = await now.person("PUT", url, { body: typed, base: pad.version, device: LAPTOP });
  expect(saved.statusCode).toBe(200);
  const sent = await now.person("POST", `${url}/send`, {
    lines: [2],
    version: saved.json().version,
    device: LAPTOP,
    thread: null,
    key: sendKey(),
  });
  expect(sent.statusCode).toBe(201);
  const text = bot.git("show", FILE);
  for (const part of ["- More", "fine ^bot", "the warden [sent](/chat/"]) {
    expect(text).toContain(part);
  }
  // In the checkout's repository, on that branch alone, and pushed by nobody here.
  expect(side()).toEqual(was);
  expect(existsSync(join(config.dataDir, "records.git"))).toBe(false);
}, 30_000);

describe("they are off, and say why", () => {
  const isOff = async (desk: TestDesk, why: string) => {
    expect(await padsOf(desk)).toMatchObject({
      on: false,
      wanted: true,
      why: expect.stringMatching(why),
    });
    expect((await desk.person("GET", `/api/pads/${DAY}`)).json().error).toBe("pads_off");
  };

  test("with a repository or a branch that cannot be used, and on again once it can", async () => {
    const nowhere = join(tempDir(), "nowhere");
    const gone = await TestDesk.start(testConfig({ DESK_PADS_REPO: nowhere }));
    await isOff(gone, "^There is no git repository at ");
    const bot = new BotRepository();
    renameSync(bot.checkout, nowhere);
    expect(await padsOf(gone)).toMatchObject({ on: true, why: null, branch: "desk/pads" });
    renameSync(nowhere, bot.checkout);
    const at = (branch: string) => deskOn(bot, { DESK_PADS_BRANCH: branch }, undefined, true);
    await isOff(await at("main"), "^The branch main is checked out");
    bot.git("branch", "notes");
    await isOff(await at("notes"), "^The branch notes holds something other than pads");
    await isOff(await at("notes/pads"), "^The repository has a branch notes, so");
  }, 20_000);

  test("lines of the bot's wait through it, and come once they are on again", async () => {
    const { desk, bot, write, release } = await padDesk({ isOld: true });
    await write(DAY, "- a");
    await add(desk, "One");
    bot.git("checkout", "-q", "desk/pads");
    await isOff(desk, "^The branch desk/pads is checked out");
    await release();
    await Bun.sleep(50);
    expect(desk.app.store.padPending.pads()).toEqual([DAY]);
    const { config } = desk.app;
    await desk.app.close();
    bot.git("checkout", "-q", "main");
    const again = await TestDesk.start(config);
    await until(async () => (await bodyOf(again)) === "- a\n- One ^bot");
  });

  test("a server that is set apart does not take the setting without a remote", () => {
    for (const apart of [apartEnv(tempDir()), { DESK_APPROVALS: "separate" }]) {
      expect(() => testConfig({ ...apart, DESK_PADS_REPO: "/somewhere" })).toThrow(
        "DESK_PADS_REPO is set on a server that is set apart",
      );
      const remote = {
        DESK_RECORDS_REMOTE: "https://example.com/a.git",
        DESK_RECORDS_TOKEN_FILE: "/x",
      };
      const { pads } = testConfig({ ...apart, ...remote, DESK_PADS_REPO: "/somewhere" });
      expect(pads).toMatchObject({ repo: null, apart: true });
    }
  });
});

test("a branch that only the remote has goes on, as on a new host", async () => {
  const first = await padDesk({ isOld: true });
  const saved = await first.write(DAY, BODY);
  first.bot.git("push", "-q", "origin", "desk/pads");
  const clone = join(tempDir(), "clone");
  Bun.spawnSync(["git", "clone", "-q", first.bot.origin, clone]);
  const desk = await TestDesk.start(testConfig({ DESK_PADS_REPO: clone }));
  expect((await desk.person("GET", `/api/pads/${DAY}`)).json().pad.version).toBe(saved.version);
  expect(first.bot.at(clone, "rev-parse", "desk/pads")).toBe(first.git("rev-parse", "desk/pads"));
});

describe("once a remote is named", () => {
  /** A Desk that kept pads the old way is started again with a remote. */
  async function moved({ isPushed, isSet }: { isPushed: boolean; isSet: boolean }) {
    const before = await padDesk({ isOld: true });
    const { bot, desk: old } = before;
    await before.write(DAY, BODY);
    await add(old, "The stove is fine");
    await old.app.close();
    if (isPushed) bot.git("push", "-q", "origin", "desk/pads");
    const env = {
      DESK_DATA_DIR: old.app.config.dataDir,
      ...(isSet ? { DESK_PADS_REPO: bot.checkout } : {}),
    };
    return { bot, env, desk: await deskOn(bot, env) };
  }
  const hasAll = async (bot: BotRepository, desk: Desk) => {
    await until(async () => (await bodyOf(desk)) === `${BODY}\n- The stove is fine ^bot`);
    await desk.app.records.sync();
    expect(bot.remote("show", FILE)).toContain("fine ^bot");
  };

  test("it wins, and the pads go on in the clone", async () => {
    const { bot, env, desk } = await moved({ isPushed: true, isSet: true });
    const left = bot.git("rev-parse", "desk/pads");
    const pads = await padsOf(desk);
    expect(pads).toMatchObject({ on: true, why: null });
    expect(pads).not.toHaveProperty("in_checkout");
    await hasAll(bot, desk);
    // The checkout's branch stays behind, which is no fault at the next start.
    expect(bot.git("rev-parse", "desk/pads")).toBe(left);
    await desk.app.close();
    expect(await padsOf(await deskOn(bot, env))).toMatchObject({ on: true });
  }, 30_000);

  test.each([
    ["with the setting still there", true],
    ["also when the setting is gone", false],
  ])(
    "pads that the remote has not keep them off until they are pushed, %s",
    async (_, isSet) => {
      const { bot, desk } = await moved({ isPushed: false, isSet });
      const why =
        "Pads that were saved before are in the bot's checkout and not at its remote yet. Nothing of them is lost. They are back once the bot has pushed the branch desk/pads.";
      expect(await padsOf(desk)).toMatchObject({ on: false, wanted: true, why });
      expect((await desk.bot("GET", "/api/bot/health")).json().pads.why).toBe(why);
      const body = { body: "- x", base: null, device: LAPTOP };
      expect((await desk.person("PUT", `/api/pads/${DAY}`, body)).json().message).toBe(why);
      expect(desk.app.store.padPending.pads()).toEqual([DAY]);
      expect(() => bot.remote("rev-parse", "--verify", "desk/pads")).toThrow();

      const from = desk.app.store.latestCursor();
      bot.git("push", "-q", "origin", "desk/pads");
      await desk.app.records.sync();
      // The page hears of it without being asked.
      expect(desk.app.store.changesAfter(from)?.map(({ type }) => type)).toContain(
        "records.changed",
      );
      expect(await padsOf(desk)).toMatchObject({ on: true, why: null });
      await hasAll(bot, desk);
    },
    30_000,
  );

  test("a checkout that is gone holds nothing up when no setting names it", async () => {
    const { bot, desk, env } = await moved({ isPushed: true, isSet: false });
    await desk.app.close();
    renameSync(bot.checkout, `${bot.checkout}.away`);
    cleanUp(() => renameSync(`${bot.checkout}.away`, bot.checkout));
    expect(await padsOf(await deskOn(bot, env))).toMatchObject({ on: true });
  }, 30_000);
});
