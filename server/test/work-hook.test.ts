import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isPlainLine } from "../src/plain.ts";
import * as harness from "./harness-events.ts";
import { tempDir } from "./helpers.ts";

/*
 * What the hook for the agent's harness lets through: a tool and a short target, and no secret.
 */

// By its path, since the skill's scripts come without types.
const { masked, seenIn, sessionIn, shortCommand, shortPath, stepOf } = (await import(
  join(import.meta.dir, "../../skills/opsbot-desk/scripts/work-hook.mjs")
)) as {
  masked: (text: string) => string;
  seenIn: (event: object, env?: object) => Promise<object | null>;
  sessionIn: (event: object) => object | null;
  shortCommand: (command: string, cwd: string) => string;
  shortPath: (path: string, cwd: string) => string;
  stepOf: (event: object, env: object) => string | null;
};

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
