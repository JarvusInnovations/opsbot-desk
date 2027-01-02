import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { resolveConfig } from "../src/config.ts";
import { CLIENT, SCOPES, testGoogle } from "./fake-google.ts";
import { HOST, PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * `calendar setup` and what `status` says of calendars, run as the bot runs them, against a stand-in
 * for Google. Google's addresses are fixed in the skill, so a test moves them in a copy of it.
 */

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
const ME = "sam@example.com";
const TRIPS = "trips@calendar.example.com";
const SIGN_IN = "made-up-sign-in-0123456789";
/** How long a slow host may take to start some programs. */
const SLOW = 30_000;

function bot(desk: Record<string, unknown> = {}) {
  const google = testGoogle();
  google.account(SIGN_IN, { [ME]: [], [TRIPS]: [], "third@calendar.example.com": [] });
  const root = tempDir();
  const skill = join(root, "opsbot-desk");
  cpSync(SKILL, skill, { recursive: true });
  const script = join(skill, "scripts/google.mjs");
  const calendars = `${google.api}/users/me/calendarList`;
  let text = readFileSync(script, "utf8");
  for (const [name, url] of [
    ["token", google.token],
    ["calendars", calendars],
  ]) {
    const before = text;
    text = text.replace(new RegExp(`^  ${name}: "https:.*",$`, "m"), `  ${name}: "${url}",`);
    if (text === before) throw new Error(`There is no address for ${name}.`);
  }
  writeFileSync(script, text);
  const settings = join(root, "opsbot.json");
  const env = { DESK_LOG_LEVEL: "warn" };
  writeFileSync(
    settings,
    `${JSON.stringify({ name: "examplebot", streams: { desk: { port: 1, person: PERSON, host: HOST, env, ...desk } }, last: [1] }, null, 4)}\n`,
  );
  const client = join(root, "application.json");
  writeFileSync(
    client,
    JSON.stringify({ installed: { ...CLIENT, project_id: "made-up-project" } }),
  );
  const start = (args: string[]) =>
    Bun.spawn([join(skill, "scripts/opsbot-desk"), ...args], {
      cwd: root,
      env: { ...process.env, HOME: root, OPSBOT_ROOT: root },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
  const printed: string[] = [];
  const end = async (child: ReturnType<typeof start>, input = "") => {
    child.stdin.write(input);
    child.stdin.end();
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    printed.push(out, err);
    return { out, err, code };
  };
  const run = (...args: string[]) => end(start(args));
  const setup = (...args: string[]) => run("calendar", "setup", ...args);
  const config = join(root, ".config/examplebot");
  return {
    root,
    google,
    client,
    config,
    printed,
    start,
    run,
    setup,
    pipe: (input: string, ...args: string[]) => end(start(args), input),
    link: (out: string) => /link: "(https:[^"]+)"/.exec(out)?.[1] ?? "",
    settings: () => JSON.parse(readFileSync(settings, "utf8")),
    text: () => readFileSync(settings, "utf8"),
    held: (name: string) => readFileSync(join(config, name), "utf8"),
    /** Signs an account in, and returns what the command said. */
    async signedIn(account = "work") {
      const { out } = await setup("--account", account, "--client", client);
      return setup("--account", account, "--code", google.allow(this.link(out), SIGN_IN));
    },
  };
}

/** Nothing that was printed has any part of a credential in it. */
function saysNoSecret({ printed }: { printed: string[] }) {
  const all = printed.join("\n");
  for (const secret of [CLIENT.client_secret, SIGN_IN, "made-up-access", "made-up-code"]) {
    expect(all).not.toContain(secret);
  }
}

describe("calendar setup", () => {
  test(
    "prints a link that asks to read calendars and for nothing else, and keeps what comes back",
    async () => {
      const it = bot();
      const first = await it.setup("--account", "work", "--client", it.client);
      expect(first.code).toBe(0);
      const link = new URL(it.link(first.out));
      expect(link.origin + link.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
      const asks = Object.fromEntries(link.searchParams);
      expect(asks).toMatchObject({
        client_id: CLIENT.client_id,
        response_type: "code",
        scope: SCOPES.join(" "),
        code_challenge_method: "S256",
        access_type: "offline",
        prompt: "consent",
      });
      expect(asks.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(asks).not.toHaveProperty("login_hint");
      // The application's id and secret were copied, and nothing else of the file.
      expect(JSON.parse(it.held("desk-google-client"))).toEqual(CLIENT);

      const back = it.google.allow(link.href, SIGN_IN);
      const second = await it.setup("--account", "work", "--code", back);
      expect(second).toMatchObject({ code: 0, err: "" });
      expect(second.out).toContain(`${ME}`);
      expect(second.out).toContain("third@calendar.example.com");
      expect(it.held("desk-google-work")).toBe(`${SIGN_IN}\n`);
      for (const name of readdirSync(it.config)) {
        expect(statSync(join(it.config, name)).mode & 0o077).toBe(0);
      }
      expect(statSync(it.config).mode & 0o077).toBe(0);
      // Nothing is shown before the person says what.
      expect(it.settings().streams.desk.env).toEqual({ DESK_LOG_LEVEL: "warn" });
      // The link counted once.
      expect((await it.setup("--account", "work", "--code", back)).out).toContain("NO_LINK");
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "writes the settings the server reads, adds to them, and takes them out again",
    async () => {
      const it = bot();
      await it.signedIn();
      const wrong = await it.setup("--account", "work", "--calendar", "nope@example.com");
      expect(wrong).toMatchObject({ code: 1, out: expect.stringContaining("NOT_FOUND") });
      const shown = ["--calendar", "primary", "--calendar", `trips:${TRIPS}`];
      const { code, out } = await it.setup("--account", "work", ...shown);
      expect(code).toBe(0);
      expect(out).toContain("this host's");
      const { env } = it.settings().streams.desk;
      expect(env).toEqual({
        DESK_LOG_LEVEL: "warn",
        DESK_GOOGLE_CLIENT_FILE: "~/.config/examplebot/desk-google-client",
        DESK_GOOGLE_ACCOUNTS: `work=~/.config/examplebot/desk-google-work;primary;trips:${TRIPS}`,
      });
      // The rest of the file is as it was.
      expect(it.settings()).toMatchObject({ name: "examplebot", last: [1] });
      expect(it.text()).toMatch(/^\{\n {4}"name"/);
      const read = Object.fromEntries(
        Object.entries(env).map(([name, value]) => [name, String(value).replace("~", it.root)]),
      );
      expect(
        resolveConfig({ DESK_ALLOWED_IDENTITY: PERSON, DESK_ALLOWED_HOSTS: HOST, ...read })
          .calendar,
      ).toEqual({
        client: { id: CLIENT.client_id, secret: CLIENT.client_secret },
        accounts: [
          {
            key: "work",
            calendars: [
              { key: "work", id: "primary" },
              { key: "work-trips", id: TRIPS },
            ],
            signIn: SIGN_IN,
            problem: null,
          },
        ],
      });

      // Another account needs no --client, and its calendar is set with its sign-in.
      const link = it.link((await it.setup("--account", ME)).out);
      expect(new URL(link).searchParams.get("login_hint")).toBe(ME);
      const back = it.google.allow(link, SIGN_IN);
      await it.setup("--account", ME, "--code", back, "--calendar", "primary");
      // One fewer calendar of the first.
      await it.setup("--account", "work", "--calendar", "primary");
      expect(it.settings().streams.desk.env.DESK_GOOGLE_ACCOUNTS).toBe(
        `work=~/.config/examplebot/desk-google-work;primary, ${ME}=~/.config/examplebot/desk-google-${ME};primary`,
      );
      expect((await it.setup("--account", "work", "--list")).out).toContain(TRIPS);

      const asked = it.google.asked.length;
      expect((await it.setup("--account", "work", "--drop")).code).toBe(0);
      expect(existsSync(join(it.config, "desk-google-work"))).toBe(false);
      expect(it.settings().streams.desk.env.DESK_GOOGLE_ACCOUNTS).toStartWith(`${ME}=`);
      await it.setup("--account", ME, "--drop");
      expect(it.settings().streams.desk.env).toEqual({ DESK_LOG_LEVEL: "warn" });
      expect(readdirSync(it.config)).toEqual([]);
      // Nothing was changed at Google.
      expect(it.google.asked.length).toBe(asked);
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "takes the code by itself, also from stdin",
    async () => {
      const it = bot();
      const first = await it.setup("--account", "work", "--client", it.client);
      const back = new URL(it.google.allow(it.link(first.out), SIGN_IN));
      const code = encodeURIComponent(back.searchParams.get("code") ?? "");
      expect(code).toContain("%2F");
      const taken = await it.pipe(
        `${code}\n`,
        "calendar",
        "setup",
        "--account",
        "work",
        "--code",
        "-",
      );
      expect(taken.code).toBe(0);
      expect(it.held("desk-google-work")).toBe(`${SIGN_IN}\n`);
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "waits for a browser on this host",
    async () => {
      const it = bot();
      const args = ["--client", it.client, "--wait", "--calendar", "primary"];
      const child = it.start(["calendar", "setup", "--account", "work", ...args]);
      const reader = child.stdout.getReader();
      let out = "";
      const more = async () => {
        const { done, value } = await reader.read();
        out += new TextDecoder().decode(value);
        return !done;
      };
      while (!it.link(out) && (await more()));
      const back = it.google.allow(it.link(out), SIGN_IN);
      // What a browser asks for besides.
      expect((await fetch(new URL("/favicon.ico", back))).status).toBe(404);
      const page = await fetch(back);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("You can close this page");
      while (await more());
      expect(await child.exited).toBe(0);
      it.printed.push(out, await new Response(child.stderr).text());
      expect(it.settings().streams.desk.env.DESK_GOOGLE_ACCOUNTS).toContain(";primary");
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "keeps nothing when the person did not allow all of it, or Google gave more",
    async () => {
      const it = bot();
      const [list = "", events = ""] = SCOPES;
      const link = async (account = "work") =>
        it.link((await it.setup("--account", account, "--client", it.client)).out);
      const code = async (pasted: string) =>
        (await it.setup("--account", "work", "--code", pasted)).out;
      const older = it.google.allow(await link(), SIGN_IN);
      const more = `${list} ${events} https://www.googleapis.com/auth/calendar.events`;
      const newer = it.google.allow(await link(), SIGN_IN, more);
      expect(await code(older)).toContain("OTHER_LINK");
      expect(await code(newer)).toContain("TOO_MUCH");
      expect(await code(newer)).toContain("NO_LINK");
      expect(await code(it.google.allow(await link(), SIGN_IN, events))).toContain("NOT_ALLOWED");
      await link();
      expect(await code("http://127.0.0.1:50000/?error=access_denied")).toContain("NOT_ALLOWED");
      // Signed in as someone else than the account says.
      const other = "alex@example.com";
      const asOther = it.google.allow(await link(other), SIGN_IN);
      const said = await it.setup("--account", other, "--code", asOther);
      expect(said.out).toContain("OTHER_ACCOUNT");
      expect(readdirSync(it.config).filter((name) => !name.endsWith(".link"))).toEqual([
        "desk-google-client",
      ]);
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "refuses what it cannot use, and repeats nothing of it",
    async () => {
      const it = bot();
      const from = async (words: string) => {
        writeFileSync(it.client, words);
        return it.setup("--account", "work", "--client", it.client);
      };
      for (const words of [
        CLIENT.client_secret,
        JSON.stringify({ web: CLIENT }),
        JSON.stringify({ type: "service_account", private_key: CLIENT.client_secret }),
      ]) {
        expect(await from(words)).toMatchObject({
          code: 1,
          out: expect.stringContaining("NO_APPLICATION"),
        });
      }
      expect((await it.setup("--account", "work")).out).toContain("add --client");
      for (const args of [
        [],
        ["--account", "a b"],
        ["--account", "work", "--code", "x", "--wait"],
        ["--account", "work", "--code", "x", "made-up-code-in-parts"],
        ["--account", "work", "--calendar", "one", "--calendar", "two"],
        ["--account", "work", "--calendar", "a:one", "--calendar", "A:two"],
        ["--account", "work", "--calendar", "a;b"],
        ["--account", "work", "--list", "--calendar", "one"],
      ]) {
        expect((await it.setup(...args)).code).toBe(2);
      }
      writeFileSync(it.client, JSON.stringify(CLIENT));
      await it.signedIn();
      chmodSync(join(it.config, "desk-google-work"), 0o644);
      expect((await it.setup("--account", "work", "--list")).out).toContain("NOT_PRIVATE");
      expect(
        it.google.asked.every(({ method, path }) => method === "GET" || path === "/token"),
      ).toBe(true);
      saysNoSecret(it);
    },
    SLOW,
  );

  test(
    "prints the settings for the person where the server is set apart, and writes none",
    async () => {
      const it = bot({ approvals: "separate" });
      const before = it.text();
      await it.signedIn();
      const { out, code } = await it.setup("--account", "work", "--calendar", "primary");
      expect(code).toBe(0);
      expect(out).toContain(
        `DESK_GOOGLE_ACCOUNTS="work=/var/lib/opsbot-desk/google/desk-google-work;primary"`,
      );
      expect(out).toContain("install -o opsbot-desk -g opsbot-desk -m 0600");
      expect(it.text()).toBe(before);
      saysNoSecret(it);
    },
    SLOW,
  );
});

test(
  "status has a row for each account, with what to do when its sign-in has ended",
  async () => {
    const it = bot();
    await it.signedIn();
    const paths = `${join(it.config, "desk-google-work")};primary`;
    const config = testConfig({
      DESK_GOOGLE_CLIENT_FILE: join(it.config, "desk-google-client"),
      DESK_GOOGLE_ACCOUNTS: `work=${paths}, home=${it.root}/gone;primary`,
    });
    // The stand-in takes the id for the account's own calendar as Google takes "primary".
    it.google.accounts.get(SIGN_IN)?.calendars.set("primary", []);
    let now = Date.parse("2027-03-10T12:00:00Z");
    const desk = await TestDesk.start(config, () => new Date(now), { google: it.google });
    await desk.app.calendar.look();
    await desk.app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = desk.app.server.address() as { port: number };
    const settings = it.settings();
    Object.assign(settings.streams.desk, {
      port,
      data_dir: config.dataDir,
      env: { DESK_GOOGLE_ACCOUNTS: "later=/x;primary" },
    });
    writeFileSync(join(it.root, "opsbot.json"), JSON.stringify(settings));
    const well = (await it.run("status")).out;
    expect(well).toContain(
      'calendar of work,true,"1 calendar, read. Last read at 2027-03-10T12:00:00.000Z."',
    );
    expect(well).toContain(
      "1 calendar, its file is no use. The file cannot be read (ENOENT). Never read.",
    );
    expect(well).toContain("calendar of later,false");
    const account = it.google.accounts.get(SIGN_IN);
    if (account) account.ended = true;
    it.google.endAccess();
    now += 60 * 60_000;
    await desk.app.calendar.look();
    const ended = (await it.run("status")).out;
    expect(ended).toContain("the sign-in has ended. Google ended the sign-in.");
    expect(ended).toContain("calendar setup --account work   makes a link for the person");
    saysNoSecret(it);
  },
  SLOW,
);
