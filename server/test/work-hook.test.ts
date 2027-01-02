import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isPlainLine } from "../src/plain.ts";
import { ITEM_ADDRESS } from "../src/references/address.ts";
import * as harness from "./harness-events.ts";
import { tempDir } from "./helpers.ts";

/*
 * What the hook for the agent's harness lets through: a tool and a short target, and no secret.
 */

// By its path, since the skill's scripts come without types.
const { foundIn, masked, seenIn, sessionIn, shortCommand, shortPath, stepOf } = (await import(
  join(import.meta.dir, "../../skills/opsbot-desk/scripts/work-hook.mjs")
)) as {
  foundIn: (event: object, env: object) => object | null;
  masked: (text: string) => string;
  seenIn: (event: object, env?: object) => Promise<object | null>;
  sessionIn: (event: object) => object | null;
  shortCommand: (command: string, cwd: string) => string;
  shortPath: (path: string, cwd: string) => string;
  stepOf: (event: object, env: object) => string | null;
};

const { addressesIn } = (await import(
  join(import.meta.dir, "../../skills/opsbot-desk/scripts/found.mjs")
)) as { addressesIn: (text: unknown) => string[] };

const CWD = "/work/app";
const step = (tool_name: string, tool_input: object, env = {}) =>
  stepOf({ tool_name, tool_input, cwd: CWD }, env);

describe("a file", () => {
  test.each([
    ["/work/app/server/src/pages.ts", "server/src/pages.ts"],
    ["/work/app/..hidden/a", "..hidden/a"],
    ["/home/sam/.ssh/config", "config"],
    ["/work/application/b.ts", "b.ts"],
    ["notes.md", "notes.md"],
    [`/work/app/${"deep/".repeat(30)}end.ts`, `…${`${"deep/".repeat(30)}end.ts`.slice(-69)}`],
  ])("%s is %s", (path, short) => {
    expect(shortPath(path, CWD)).toBe(short);
  });
});

describe("a command", () => {
  test.each([
    ["bun test", "bun test"],
    ["cd /work/app && bun test /work/app/server/a.test.ts", "bun test server/a.test.ts"],
    [`ls ${homedir()}/notes`, "ls ~/notes"],
    ["cat > .env <<EOF\nSECRET=1\nEOF", "cat > .env <<EOF"],
    ["a  b\tc", "a b c"],
    [`x ${"word ".repeat(30)}`, `x ${"word ".repeat(11)}wo…`],
    ["sed -n 1,20p client/src/StateIcon.tsx", "sed -n 1,20p client/src/StateIcon.tsx"],
    ["grep -rn 'foo == bar' src", "grep -rn 'foo == bar' src"],
  ])("%j is %j", (command, short) => {
    expect(shortCommand(command, CWD)).toBe(short);
  });

  test.each([
    "API_KEY=hunter2 bun x",
    "export A='x hunter2 y' && ls",
    'A="x hunter2" B=c ls',
    'A="$(cat hunter2)" run hunter2',
    "A=`cat hunter2` run",
    "tool --name=hunter2",
    "tool --token hunter2",
    'tool --api-key "a hunter2"',
    "curl -H 'X-Key: hunter2' https://example.com",
    "curl -u me:hunter2 https://example.com",
    "curl https://me:hunter2@example.com/",
    "curl 'https://example.com/?key=hunter2'",
    "sshpass -p hunter2 ssh host",
    "mysql -phunter2 db",
    "echo hunter2 | docker login --password-stdin",
    "echo 'a > hunter2' > file",
    "cat <<< hunter2",
    "say 'Authorization: Bearer hunter2'",
    "tool ghp_hunter2hunter2",
    "tool sk-hunter2hunter2",
    "tool aB3hunter2dE5fG6hJ7kL8",
    // Cut in the middle, it no longer looks like a secret.
    `${"word ".repeat(10)}ghp_hunter2hunter2hunter2`,
  ])("hides the secret in: %s", (command) => {
    const short = shortCommand(command, CWD);
    expect(short).not.toContain("hunter2");
    expect([...short].length).toBeLessThanOrEqual(60);
  });

  test("a long hash or id goes too, and a long plain word stays", () => {
    expect(masked("git show 3f0c9a41d2e7b8c6a5f4e3d2c1b0a99887766554")).toBe("git show ***");
    expect(masked("open a-very-long-name-without-numbers")).toBe(
      "open a-very-long-name-without-numbers",
    );
  });
});

describe("a step", () => {
  test.each<[string, object, string]>([
    ["Edit", { file_path: "/work/app/a.ts", old_string: "PRIVATE" }, "Edit a.ts"],
    ["Write", { file_path: "/work/app/a.ts", content: "PRIVATE" }, "Write a.ts"],
    ["Bash", { command: "bun test", description: "PRIVATE" }, "Bash bun test"],
    ["Grep", { pattern: "TODO.*fix", path: "/PRIVATE" }, "Grep TODO.*fix"],
    [
      "WebFetch",
      { url: "https://example.com/PRIVATE?a=b", prompt: "PRIVATE" },
      "WebFetch example.com",
    ],
    ["WebFetch", { url: "PRIVATE" }, "WebFetch"],
    ["Agent", { description: "Find the routes", prompt: "PRIVATE" }, "Agent Find the routes"],
    // A tool that is not known is named, and what it was given is not.
    ["mcp__mail__read", { id: "PRIVATE", file_path: "PRIVATE" }, "mcp__mail__read"],
    ["constructor", { command: "PRIVATE" }, "constructor"],
    ["Bash", { command: ["PRIVATE"] }, "Bash"],
  ])("%s %j is %j", (tool, input, line) => {
    expect(step(tool, input)).toBe(line);
  });

  test("is left out for the harness's bookkeeping and for the tools the operator names", () => {
    expect(step("SubagentHandback", { message: "PRIVATE" })).toBeNull();
    const env = { DESK_WORK_SILENT: "mcp__bank__*, Glob", DESK_WORK_NAME_ONLY: "Bash" };
    expect(step("mcp__bank__balance", {}, env)).toBeNull();
    expect(step("mcp__bankers", {}, env)).toBe("mcp__bankers");
    expect(step("Glob", { pattern: "*" }, env)).toBeNull();
    expect(step("Bash", { command: "ls" }, env)).toBe("Bash");
  });

  test("is always a line the Desk takes", () => {
    for (const command of [
      "a\u202Eb\u0007",
      "\u00A0x\u3000y",
      "é\u0301 漢字",
      "🧰".repeat(200),
      " ",
    ]) {
      const line = step("Bash", { command }) ?? "";
      expect(isPlainLine(line)).toBe(true);
      expect([...line].length).toBeLessThanOrEqual(120);
      expect(line).not.toBe("");
    }
    expect([...(step("x".repeat(300), {}) ?? "")]).toHaveLength(120);
  });
});

describe("a report", () => {
  const PR = "https://github.com/example/trail/pull/12";
  test.each([
    [`Opened ${PR}.`, [PR]],
    [`**PR:** ${PR}, and [it](https://github.com/example/a.b_c-d/issues/7)`, [PR, 7]],
    [`\`${PR}\`\n- <${PR}>\n*${PR}*`, [PR]],
    [`PR ${PR}\nhead 0a1b2c`, [PR]],
    ["Nothing yet.", []],
    ["http://github.com/example/trail/pull/12", []],
    ["https://www.github.com/example/trail/pull/12", []],
    ["https://github.com.example.com/example/trail/pull/12", []],
    ["https://github.com@example.com/example/trail/pull/12", []],
    ["https://me:hunter2@github.com/example/trail/pull/12", []],
    ["https://example.com/?to=https://github.com/example/trail/pull/12", []],
    ["https://example.com/https://github.com/example/trail/pull/12", []],
    ["https://api.github.com/repos/example/trail/pulls/12", []],
    ["https://gitlab.com/example/trail/pull/12", []],
    [`${PR}/files ${PR}#issuecomment-3 ${PR}?w=1 ${PR}x ${PR}.5`, []],
    ["https://github.com/example/trail/pull/new", []],
    ["https://github.com/example/trail/pull/012", []],
    ["https://github.com/example/../pull/12", []],
    ["https://github.com/example/trail/tree/main/pull/12", []],
    ["example/trail#12", []],
  ])("names in %j", (text, named) => {
    const all = named.map((one) =>
      typeof one === "number" ? `https://github.com/example/a.b_c-d/issues/${one}` : one,
    );
    expect(addressesIn(text)).toEqual(all);
    // The server takes what the hook finds.
    for (const address of all) expect(address).toMatch(new RegExp(ITEM_ADDRESS));
  });

  test("has ten at most, and is no report when it is not text", () => {
    const many = Array.from({ length: 30 }, (_, i) => `https://github.com/a/b/pull/${i + 1}`);
    expect(addressesIn(many.join(" "))).toEqual(many.slice(0, 10));
    expect(addressesIn({ PR })).toEqual([]);
  });

  const text = `PRIVATE ${PR} PRIVATE`;
  const ref = harness.WORKER;
  const messaged = { ...harness.reported, tool_name: "SendMessage", tool_input: { message: text } };
  test.each<[string, object, object | null]>([
    ["the final report", { ...harness.reported, tool_input: { message: text } }, { ref }],
    ["the last words", { ...harness.stopped(""), last_assistant_message: text }, { ref }],
    ["a message to who started it", messaged, { ref }],
    [
      "a message to another subagent",
      { ...messaged, tool_response: { success: true, queuedForAgent: true } },
      null,
    ],
    [
      "one not delivered",
      { ...harness.reported, tool_input: { message: text }, tool_response: { success: false } },
      null,
    ],
    ["a command", { ...harness.step, tool_input: { command: text } }, null],
    ["the session's own", { ...harness.sessionStopped(), last_assistant_message: text }, null],
  ])("is read from %s, and only its addresses leave", (_, event, found) => {
    const said = foundIn(event, {});
    expect(said).toEqual(found && { ...found, references: [PR] });
    expect(JSON.stringify(said)).not.toContain("PRIVATE");
  });
});

describe("the branch", () => {
  const git = (cwd: string, ...args: string[]) => {
    const { exitCode, stderr } = Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd },
    );
    if (exitCode) throw new Error(stderr.toString());
  };
  /** The bot's checkout, and a worktree of another repository where a worker is on its branch. */
  function checkouts(remote = "git@github.com:example/trail.git") {
    const dir = tempDir();
    const [bot, trail, tree] = ["bot", "trail", "tree"].map((name) => join(dir, name)) as [
      string,
      string,
      string,
    ];
    for (const repo of [bot, trail]) {
      git(dir, "init", "-q", "-b", "main", repo);
      git(repo, "commit", "-q", "--allow-empty", "-m", "First");
    }
    git(bot, "remote", "add", "origin", "https://github.com/example/bot.git");
    git(trail, "remote", "add", "origin", remote);
    git(trail, "worktree", "add", "-q", "-b", "feat/night-colors", tree);
    return { bot, trail, tree, env: { CLAUDE_PROJECT_DIR: bot } };
  }
  const found = { ref: harness.WORKER, repo: "example/trail", branch: "feat/night-colors" };

  test("is that of the worktree an event happened in", () => {
    const { bot, tree, env } = checkouts();
    mkdirSync(join(tree, "src"));
    for (const event of [harness.started, harness.step, harness.stopped("")]) {
      expect(foundIn({ ...event, cwd: join(tree, "src") }, env)).toEqual(found);
    }
    // It made its branch after it began.
    git(tree, "switch", "-q", "-c", "feat/other");
    expect(foundIn({ ...harness.step, cwd: tree }, env)).toMatchObject({ branch: "feat/other" });
    // A worktree of the bot's own repository is a worker's too.
    const own = join(bot, ".claude/worktrees/agent-1");
    git(bot, "worktree", "add", "-q", "-b", "fix/hook", own);
    expect(foundIn({ ...harness.step, cwd: own }, env)).toMatchObject({
      repo: "example/bot",
      branch: "fix/hook",
    });
  });

  test("is that of the file it writes, and never of one it reads or may not name", () => {
    const { bot, tree, env } = checkouts();
    const call = (tool_name: string) => ({
      ...harness.step,
      cwd: bot,
      tool_name,
      tool_input: { file_path: join(tree, "new/a.ts"), content: "PRIVATE" },
    });
    expect(foundIn(call("Write"), env)).toEqual(found);
    expect(foundIn(call("Edit"), env)).toEqual(found);
    expect(foundIn(call("Read"), env)).toBeNull();
    expect(foundIn(call("Edit"), { ...env, DESK_WORK_NAME_ONLY: "Edit" })).toBeNull();
  });

  test("is not said where it is not certain", () => {
    const { bot, trail, tree, env } = checkouts();
    const on = (cwd: string, more: object = env) => foundIn({ ...harness.step, cwd }, more);
    // The bot's own checkout, whatever it is on; a branch that all share; and no checkout at all.
    git(bot, "switch", "-q", "-c", "feat/mine");
    expect(on(bot)).toBeNull();
    expect(on(trail)).toBeNull();
    expect(on(tempDir())).toBeNull();
    expect(on(join(tree, "gone"))).toEqual(found);
    // Without the bot's checkout nothing tells it from a worker's.
    expect(on(tree, {})).toBeNull();
    expect(on(tree, { OPSBOT_ROOT: tree })).toBeNull();
    git(tree, "switch", "-q", "--detach");
    expect(on(tree)).toBeNull();
  });

  test.each([
    ["https://github.com/example/trail", true],
    ["https://token:hunter2@github.com/example/trail.git", true],
    ["ssh://git@github.com/example/trail.git", true],
    ["https://gitlab.com/example/trail.git", false],
    ["https://github.com.example.com/example/trail.git", false],
    ["git@github.com-work:example/trail.git", false],
    ["/srv/git/trail", false],
  ])("has the repository of its origin: %s", (remote, is) => {
    const { tree, env } = checkouts(remote);
    const said = foundIn({ ...harness.step, cwd: tree }, env);
    expect(said).toEqual(is ? found : null);
  });
});

describe("an event", () => {
  const { WORKER: ref, SHELL, foreign, shell } = harness;
  const transcript = (text = harness.TRANSCRIPT) => {
    const file = join(tempDir(), "agent.jsonl");
    writeFileSync(file, text);
    return file;
  };
  const stop = (...tasks: object[]) => harness.stopped(transcript(), ...tasks);

  test.each<[string, object, object | null]>([
    ["a tool call", harness.step, { ref, step: "Bash bun test" }],
    ["a start or a resume", harness.started, { ref, seen: "started" }],
    ["the final report", harness.reported, { ref, seen: "reported" }],
    [
      "a report that was not delivered",
      { ...harness.reported, tool_response: { success: false } },
      null,
    ],
    ["a message that resumed it", harness.resumed, { ref, seen: "more" }],
    ["a message that it gets while it runs", harness.queued, { ref, seen: "more" }],
    ["a message that reached nobody", harness.refused, null],
    ["a stop from outside", harness.killed(), { ref, seen: "stopped" }],
    ["a stop of a shell", harness.killed(SHELL, "local_bash"), null],
    ["an API error", harness.died, { ref, seen: "stopped", why: "an API error (rate limit)" }],
    ["an API error of the session's own", { ...harness.died, agent_id: undefined }, null],
    ["a stop of the session", harness.sessionStopped(shell), null],
    ["something else", { hook_event_name: "Notification", agent_id: ref }, null],
  ])("%s", async (_, event, seen) => {
    const said = await seenIn(event, {});
    expect(said).toEqual(seen);
    expect(JSON.stringify(said)).not.toContain("PRIVATE");
  });

  test("a stop with nothing under way, or only what others started, is an end", async () => {
    const end = { ref, seen: "ended" };
    expect(await seenIn(stop(), {})).toEqual(end);
    expect(await seenIn(stop(foreign), {})).toEqual(end);
    const { background_tasks: _, ...without } = stop();
    expect(await seenIn(without, {})).toEqual(end);
  });

  test("a stop with work of its own under way is a wait, and says for what", async () => {
    const wait = { ref, seen: "paused", on: "Full test run", waits: [SHELL] };
    expect(await seenIn(stop(foreign, shell), {})).toEqual(wait);
    expect(await seenIn(stop(shell), { DESK_WORK_NAME_ONLY: "Bash" })).toMatchObject({
      on: "shell",
    });
    const secret = { ...shell, description: "Call it with --token hunter2" };
    expect(JSON.stringify(await seenIn(stop(secret), {}))).not.toContain("hunter2");
  });

  test("what it started is found though its transcript comes a moment late", async () => {
    const file = transcript("");
    const seen = seenIn(harness.stopped(file, shell), {});
    setTimeout(() => writeFileSync(file, harness.TRANSCRIPT), 700);
    expect(await seen).toMatchObject({ seen: "paused" });
  });

  test.each([
    [`Command running in background with ID: ${SHELL}. Output is being written to: /tmp/x`, true],
    [`Command was moved to the background (ID: ${SHELL}) after running for 180s.`, true],
    [`Monitor started (task ${SHELL}, expires in 30 min)`, true],
    [`Killed ${SHELL}`, false],
    [`Command running in background with ID: ${SHELL}2.`, false],
  ])("and by what the tool said, where the line has no more: %s", async (content, own) => {
    const message = { role: "user", content: [{ type: "tool_result", content }] };
    const file = transcript(`${JSON.stringify({ type: "user", message })}\n{"type":"us`);
    expect(await seenIn(harness.stopped(file, shell), {})).toMatchObject({
      seen: own ? "paused" : "ended",
    });
  });

  test("a subagent waits for one it started, and without a terminal it does not", async () => {
    const inner = { id: "a9inner", type: "subagent", description: "Look at the grid" };
    const file = transcript(JSON.stringify({ toolUseResult: { agentId: inner.id } }));
    const event = harness.stopped(file, inner);
    const on = "Look at the grid";
    expect(await seenIn(event, { CLAUDE_CODE_ENTRYPOINT: "cli" })).toMatchObject({ on });
    expect(await seenIn(event, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" })).toEqual({
      ref,
      seen: "ended",
    });
  });

  test("of the session says what is still alive in it, and when it is over", () => {
    const session = harness.step.session_id;
    expect(sessionIn(harness.sessionStopped(harness.self, shell))).toEqual({
      session,
      alive: [ref, SHELL],
    });
    expect(sessionIn(harness.sessionStopped())).toEqual({ session, alive: [] });
    expect(sessionIn({ ...harness.sessionStopped(), background_tasks: undefined })).toBeNull();
    expect(sessionIn(harness.sessionEnded("other"))).toEqual({ session, alive: [], over: true });
    // The process goes on.
    expect(sessionIn(harness.sessionEnded("clear"))).toBeNull();
    expect(sessionIn(harness.step)).toBeNull();
  });
});
