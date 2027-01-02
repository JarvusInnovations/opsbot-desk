import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../src/config.ts";
import { tempDir } from "./helpers.ts";

const PERSON = { DESK_ALLOWED_IDENTITY: "sam@example.com", DESK_ALLOWED_HOSTS: "desk.example.com" };

describe("sign-in", () => {
  test("refuses to start when neither mode is chosen, naming both", () => {
    expect(() => resolveConfig({})).toThrow(/DESK_ALLOWED_IDENTITY.*DESK_DEV=1/s);
  });
  test("refuses to start when both are chosen", () => {
    expect(() => resolveConfig({ ...PERSON, DESK_DEV: "1" })).toThrow(/both set/);
  });
  test("refuses the development mode inside a service unit", () => {
    expect(() => resolveConfig({ DESK_DEV: "1", OPSBOT_HOOK: "monitor" })).toThrow(
      /unit the kit runs/,
    );
  });
  test("refuses a mistyped development flag instead of guessing", () => {
    expect(() => resolveConfig({ DESK_DEV: "ture" })).toThrow(/DESK_DEV must be/);
  });
  test("development mode is off by default", () => {
    expect(resolveConfig(PERSON).auth).toEqual({
      kind: "proxy",
      identityHeader: "tailscale-user-login",
      nameHeader: "tailscale-user-name",
      allowed: "sam@example.com",
      hosts: ["desk.example.com"],
    });
  });
  test("the header names are settings", () => {
    const { auth } = resolveConfig({ ...PERSON, DESK_IDENTITY_HEADER: "X-Who" });
    expect(auth).toMatchObject({ identityHeader: "x-who" });
  });
});

describe("the names it is served at", () => {
  const hosts = (value: string) => {
    const { auth } = resolveConfig({ ...PERSON, DESK_ALLOWED_HOSTS: value });
    return auth.kind === "proxy" && auth.hosts;
  };
  test("are required", () => {
    expect(() => hosts("")).toThrow(/DESK_ALLOWED_HOSTS is not set/);
  });
  test("may be several, with a port or in capitals", () => {
    expect(hosts("Desk.example.com, desk.example.com:8443")).toEqual([
      "desk.example.com",
      "desk.example.com:8443",
    ]);
  });
  test.each(["https://desk.example.com", "desk.example.com/", "*", "a b", "desk.example.com:443"])(
    "%p is refused",
    (value) => {
      expect(() => hosts(value)).toThrow(/must be host names/);
    },
  );
});

describe("values", () => {
  test("only a loopback address may be bound", () => {
    expect(resolveConfig(PERSON).host).toBe("127.0.0.1");
    expect(() => resolveConfig({ ...PERSON, DESK_HOST: "0.0.0.0" })).toThrow(/loopback/);
  });
  test.each([
    ["DESK_PORT", "80a"],
    ["DESK_PORT", "70000"],
    ["DESK_NIGHTLY_AT", "25:00"],
    ["DESK_MAX_ATTACHMENT_MB", "0"],
    ["DESK_MAX_STORAGE_MB", "lots"],
    ["DESK_PUSH_CONTACT", "nobody"],
    ["DESK_LOG_LEVEL", "loud"],
  ])("%s=%s stops the server and names the setting", (name, value) => {
    expect(() => resolveConfig({ ...PERSON, [name]: value })).toThrow(name);
  });
  test("the nightly time is minutes after midnight", () => {
    expect(resolveConfig({ ...PERSON, DESK_NIGHTLY_AT: "4:05" }).nightlyAt).toBe(245);
  });
});

describe("approvals", () => {
  const mode = (env: Record<string, string> = {}) =>
    resolveConfig({ ...PERSON, DESK_DATA_DIR: "/data/desk", ...env }).approvals;

  test("are off unless a setting turns them on", () => {
    expect(mode()).toMatchObject({ mode: "off", repo: null, makesRepo: false });
    expect(mode({ DESK_APPROVALS: " " }).mode).toBe("off");
    for (const name of ["off", "plain", "separate"] as const) {
      expect(mode({ DESK_APPROVALS: name }).mode).toBe(name);
    }
  });
  test("are separate on a Desk that was set apart before there was a choice", () => {
    for (const env of [{ DESK_BOT_USER: "examplebot" }, { DESK_REPO: "/data/repo" }] as Record<
      string,
      string
    >[]) {
      expect(mode(env).mode).toBe("separate");
      expect(mode({ ...env, DESK_APPROVALS: "off" }).mode).toBe("off");
    }
  });
  test("refuse a word that is none of the three", () => {
    for (const word of ["on", "1", "true", "seperate"]) {
      expect(() => mode({ DESK_APPROVALS: word })).toThrow(/must be off, plain or separate/);
    }
  });
  test("keep their records beside the data in plain mode, or where it is said", () => {
    expect(mode({ DESK_APPROVALS: "plain" })).toMatchObject({
      repo: "/data/desk-approvals",
      makesRepo: true,
    });
    expect(mode({ DESK_APPROVALS: "plain", DESK_REPO: "/data/repo" })).toMatchObject({
      repo: "/data/repo",
      makesRepo: false,
    });
    expect(mode({ DESK_APPROVALS: "separate" })).toMatchObject({ repo: null, makesRepo: false });
  });
});

describe("reading GitHub", () => {
  const TOKEN = "made-up-token-0123456789";
  const github = (env: Record<string, string | undefined>) =>
    resolveConfig({ ...PERSON, ...env }).github;

  test("is off by default, and no repository has a tag", () => {
    expect(github({})).toEqual({ tokens: [], tags: new Map(), mergeTokens: [] });
  });
  test("takes the token from the environment or from a file, and not from both", () => {
    const file = join(tempDir(), "token");
    writeFileSync(file, `${TOKEN}\n`);
    const all = [{ for: "*", token: TOKEN, problem: null }];
    expect(github({ DESK_GITHUB_TOKEN: TOKEN }).tokens).toEqual(all);
    expect(github({ DESK_GITHUB_TOKEN_FILE: file }).tokens).toEqual(all);
    expect(() => github({ DESK_GITHUB_TOKEN: TOKEN, DESK_GITHUB_TOKEN_FILE: file })).toThrow(
      /both set/,
    );
  });
  test("says what is wrong with a token and never what it is", () => {
    const file = join(tempDir(), "token");
    writeFileSync(file, `${TOKEN}\nanother line`);
    for (const env of [
      { DESK_GITHUB_TOKEN: `${TOKEN} x` },
      { DESK_GITHUB_TOKEN_FILE: file },
      { DESK_GITHUB_TOKEN_FILE: `${file}-gone` },
    ]) {
      let said = "";
      try {
        github(env);
      } catch (error) {
        said = String(error);
      }
      expect(said).toContain("DESK_GITHUB_TOKEN");
      expect(said).not.toContain(TOKEN);
    }
  });
  test("takes a token for each owner, for one repository and for all others", () => {
    const dir = tempDir();
    const held = (name: string, words: string) => {
      writeFileSync(join(dir, name), `${words}\n`);
      return join(dir, name);
    };
    // What a file is called says nothing of whose it is.
    const [one, two] = [held("exampleorg", `${TOKEN}-1`), held("a label=2", `${TOKEN}-2`)];
    const pairs = `ExampleUser=${one}, exampleorg = ${two},Example/Trail=${one},*=${two},`;
    const tokens = (env: Record<string, string>) =>
      github(env).tokens.map((token) => [token.for, token.token]);
    expect(tokens({ DESK_GITHUB_TOKEN_FILES: pairs })).toEqual([
      ["exampleuser", `${TOKEN}-1`],
      ["exampleorg", `${TOKEN}-2`],
      ["example/trail", `${TOKEN}-1`],
      ["*", `${TOKEN}-2`],
    ]);
    expect(
      tokens({ DESK_GITHUB_TOKEN_FILES: `exampleorg=${one}`, DESK_GITHUB_TOKEN_FILE: two }),
    ).toEqual([
      ["exampleorg", `${TOKEN}-1`],
      ["*", `${TOKEN}-2`],
    ]);
    for (const name of ["DESK_GITHUB_TOKEN_FILE", "DESK_GITHUB_TOKEN"]) {
      const value = name.endsWith("FILE") ? two : TOKEN;
      expect(() => github({ DESK_GITHUB_TOKEN_FILES: `*=${one}`, [name]: value })).toThrow(
        `has an entry for * and ${name} is set`,
      );
    }
    expect(() =>
      github({ DESK_GITHUB_TOKEN_FILES: `exampleorg=${one},ExampleOrg=${two}` }),
    ).toThrow("names ExampleOrg twice");
  });
  test("keeps an owner whose file is no use, beside the others", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "good"), TOKEN);
    writeFileSync(join(dir, "two"), `${TOKEN}\n${TOKEN}`);
    const pairs = `a=${dir}/gone,b=${dir}/two,c=${dir}/good,d=${TOKEN}`;
    const { tokens } = github({ DESK_GITHUB_TOKEN_FILES: pairs });
    expect(tokens).toEqual([
      { for: "a", token: null, problem: "The file cannot be read (ENOENT)." },
      { for: "b", token: null, problem: "The file must hold one token and nothing else." },
      { for: "c", token: TOKEN, problem: null },
      // The token itself in the place of its file.
      { for: "d", token: null, problem: "The file cannot be read (ENOENT)." },
    ]);
  });
  test.each([TOKEN, `example/a/b=${TOKEN}`, `=${TOKEN}`, "exampleorg=", `-a=${TOKEN}`])(
    "refuses a token setting it cannot read, and does not repeat it: %s",
    (value) => {
      let said = "";
      try {
        github({ DESK_GITHUB_TOKEN_FILES: `ok=/x,${value}` });
      } catch (error) {
        said = String(error);
      }
      expect(said).toContain("DESK_GITHUB_TOKEN_FILES must be");
      expect(said).toContain("entry 2");
      expect(said).not.toContain(TOKEN);
    },
  );
  test("takes the files of the tokens to merge with apart, and opens none of them", () => {
    const pairs = "ExampleOrg=/gone/org, exampleorg/Trail=~/trail";
    const { tokens, mergeTokens } = github({ DESK_GITHUB_MERGE_TOKEN_FILES: pairs });
    expect(tokens).toEqual([]);
    expect(mergeTokens).toEqual([
      { for: "exampleorg", file: "/gone/org" },
      { for: "exampleorg/trail", file: join(homedir(), "trail") },
    ]);
  });
  test.each([TOKEN, `*=${TOKEN}`, `a/b/c=${TOKEN}`, "exampleorg="])(
    "refuses a setting for merging that it cannot read, and does not repeat it: %s",
    (value) => {
      let said = "";
      try {
        github({ DESK_GITHUB_MERGE_TOKEN_FILES: `ok=/x,${value}` });
      } catch (error) {
        said = String(error);
      }
      expect(said).toContain("DESK_GITHUB_MERGE_TOKEN_FILES must be owner=path or owner/repo");
      expect(said).toContain("entry 2");
      expect(said).not.toContain(TOKEN);
    },
  );
  test("refuses a file to merge with that it reads GitHub with", () => {
    const file = join(tempDir(), "token");
    writeFileSync(file, TOKEN);
    const merging = { DESK_GITHUB_MERGE_TOKEN_FILES: `exampleorg=${file}` };
    for (const reading of [
      { DESK_GITHUB_TOKEN_FILES: `other=${file}` },
      { DESK_GITHUB_TOKEN_FILE: file },
    ]) {
      expect(() => github({ ...merging, ...reading })).toThrow("the same file for exampleorg");
    }
  });
  test("reads the tags of repositories, whatever the case of their names", () => {
    const { tags } = github({ DESK_REPO_TAGS: "Example/Trail=TRAIL, example/site = Web site," });
    expect([...tags]).toEqual([
      ["example/trail", "TRAIL"],
      ["example/site", "Web site"],
    ]);
  });
  test.each(["trail=TRAIL", "example/trail", "example/trail=", "example/trail=<b>", "a/b=C#1"])(
    "refuses a tag setting it cannot read: %s",
    (value) => {
      expect(() => github({ DESK_REPO_TAGS: value })).toThrow(/DESK_REPO_TAGS must be/);
    },
  );
});
