import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeBackup, pruneBackups, restoreBackup, verifyBackup } from "../src/backup.ts";
import { nextRun, runNightly } from "../src/nightly.ts";
import { Store } from "../src/store/store.ts";
import { PERSON, PNG, TestDesk, tempDir, testConfig } from "./helpers.ts";

const nightly = (desk: TestDesk, backupDir: string | null = null, backupKeep = 14) =>
  runNightly({
    store: desk.app.store,
    blobs: desk.app.blobs,
    push: desk.app.push,
    log: desk.app.log,
    at: 210,
    backupDir,
    backupKeep,
  });

async function filled() {
  const desk = await TestDesk.start();
  const file = await desk.file("map.png", PNG);
  const asked = await desk.say("Keep this safe", undefined, { files: [file.id] });
  await desk.post(asked, { step: "Reading" });
  await desk.post(asked, { text: "It is safe." });
  return { desk, asked, file, dataDir: desk.app.config.dataDir };
}

describe("the store", () => {
  test("runs with write-ahead logging and private files", async () => {
    const { dataDir } = await filled();
    const db = new Database(join(dataDir, "desk.sqlite"), { readonly: true });
    expect(db.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    db.close();
    expect(statSync(dataDir).mode & 0o077).toBe(0);
    expect(statSync(join(dataDir, "bot-token")).mode & 0o077).toBe(0);
  });

  test("has one writer: a second server on the same directory does not start", async () => {
    const { dataDir } = await filled();
    expect(() => new Store(dataDir)).toThrow(/Another Desk server/);
  });

  test("refuses a store written by a newer version", () => {
    const dir = tempDir();
    new Store(dir).close();
    const db = new Database(join(dir, "desk.sqlite"));
    db.run("PRAGMA user_version = 99");
    db.close();
    expect(() => new Store(dir)).toThrow(/version 99/);
  });
});

describe("the nightly check", () => {
  test("its result is recorded and lands on the Desk", async () => {
    const { desk } = await filled();
    expect(await nightly(desk)).toMatchObject([{ kind: "integrity", ok: true }]);
    const { checks } = (await desk.person("GET", "/api/me")).json();
    expect(checks).toMatchObject([{ kind: "integrity", ok: true }]);
    expect(desk.pushed).toEqual([]);
  });

  test("a missing attachment is a failure, and is pushed", async () => {
    const { desk, file, dataDir } = await filled();
    desk.app.store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    rmSync(join(dataDir, "attachments", file.id));
    const [result] = await nightly(desk);
    expect(result).toMatchObject({ ok: false, detail: expect.stringContaining("1 attachments") });
    expect((await desk.bot("GET", "/api/bot/health")).json().checks).toMatchObject([{ ok: false }]);
    expect(desk.pushed[0]?.payload).toMatchObject({ title: "The nightly check failed" });
  });

  test("a damaged search index is a failure", async () => {
    const { desk, dataDir } = await filled();
    const db = new Database(join(dataDir, "desk.sqlite"));
    db.run("INSERT INTO messages_fts (messages_fts) VALUES ('delete-all')");
    db.close();
    expect(await nightly(desk)).toMatchObject([
      { ok: false, detail: expect.stringContaining("search index") },
    ]);
  });

  test("uploads never sent are removed after a day, and nothing else is", async () => {
    const { desk, file, dataDir } = await filled();
    const unsent = await desk.file("unsent.txt", Buffer.from("x"));
    await nightly(desk);
    expect(readdirSync(join(dataDir, "attachments")).toSorted()).toEqual(
      [file.id, unsent.id].toSorted(),
    );
    const db = new Database(join(dataDir, "desk.sqlite"));
    db.run("UPDATE attachments SET created_at = '2020-01-01T00:00:00.000Z'");
    db.close();
    await nightly(desk);
    expect(readdirSync(join(dataDir, "attachments"))).toEqual([file.id]);
  });

  test("runs at the next time the clock shows it", () => {
    expect(nextRun(new Date(2026, 5, 1, 2, 0), 210)).toEqual(new Date(2026, 5, 1, 3, 30));
    expect(nextRun(new Date(2026, 5, 1, 3, 30), 210)).toEqual(new Date(2026, 5, 2, 3, 30));
  });
});

describe("backup and restore", () => {
  test("a backup made while the server runs restores to a working Desk", async () => {
    const { desk, asked, file, dataDir } = await filled();
    const into = tempDir();
    const { path, manifest } = await makeBackup(dataDir, into);
    expect(manifest).toMatchObject({ threads: 1, messages: 2, attachments: 1 });
    await desk.say("written after the backup", asked.thread);

    const target = join(tempDir(), "restored");
    await restoreBackup(path, target);
    const restored = await TestDesk.start(testConfig({ DESK_DATA_DIR: target }));
    const { messages } = (
      await restored.person("GET", `/api/threads/${asked.thread}/messages`)
    ).json();
    expect(messages.map((m: { text: string }) => m.text)).toEqual([
      "Keep this safe",
      "It is safe.",
    ]);
    const got = await restored.person("GET", `/api/attachments/${file.id}`);
    expect(got.rawPayload.equals(PNG)).toBe(true);
    expect((await restored.person("GET", "/api/search?q=safe")).json().hits).toHaveLength(2);
    await restored.say("and it can be written to", asked.thread);
    // Same devices, but no page may resume a stream from the store this one came from.
    expect(restored.app.push.publicKey).toBe(desk.app.push.publicKey);
    expect(restored.app.store.epoch()).not.toBe(desk.app.store.epoch());
  });

  test("refuses a running Desk, and sets an existing one aside only when told to", async () => {
    const { desk, dataDir } = await filled();
    const { path } = await makeBackup(dataDir, tempDir());
    await expect(restoreBackup(path, dataDir, { setAside: true })).rejects.toThrow(/is running/);
    await desk.app.close();
    await expect(restoreBackup(path, dataDir)).rejects.toThrow(/--set-aside/);
    const { setAside } = await restoreBackup(path, dataDir, { setAside: true });
    expect(existsSync(join(setAside ?? "", "desk.sqlite"))).toBe(true);
    expect(existsSync(join(dataDir, "desk.sqlite"))).toBe(true);
  });

  test("a damaged backup is noticed and not restored", async () => {
    const { file, dataDir } = await filled();
    const { path } = await makeBackup(dataDir, tempDir());
    expect(await verifyBackup(path)).toEqual([]);
    writeFileSync(join(path, "attachments", file.id), "changed");
    expect(await verifyBackup(path)).toEqual([`attachment ${file.id} is damaged`]);
    const target = join(tempDir(), "restored");
    await expect(restoreBackup(path, target)).rejects.toThrow(/not whole/);
    expect(existsSync(target)).toBe(false);
  });

  test("the night makes a backup, keeps the newest, and leaves other files alone", async () => {
    const { desk } = await filled();
    const into = tempDir();
    writeFileSync(join(into, "desk-notes.txt"), "mine");
    for (let i = 0; i < 3; i++) await nightly(desk, into, 2);
    expect(readdirSync(into).filter((name) => /^desk-\d/.test(name))).toHaveLength(2);
    expect(existsSync(join(into, "desk-notes.txt"))).toBe(true);
    expect(await pruneBackups(into, 1)).toHaveLength(1);
    expect((await desk.person("GET", "/api/me")).json().checks).toMatchObject([
      { kind: "integrity", ok: true },
      { kind: "backup", ok: true },
    ]);
  });

  test("a backup that cannot be made is a failure on the Desk and leaves nothing half made", async () => {
    const { desk, file, dataDir } = await filled();
    rmSync(join(dataDir, "attachments", file.id));
    const into = tempDir();
    expect(await nightly(desk, into)).toMatchObject([{ ok: false }, { kind: "backup", ok: false }]);
    expect(readdirSync(into)).toEqual([]);
  });

  test("the commands work from a shell", async () => {
    const { dataDir } = await filled();
    const into = tempDir();
    const run = (script: string, ...args: string[]) => {
      const { exitCode, stdout, stderr } = Bun.spawnSync({
        cmd: [process.execPath, "run", join(import.meta.dir, `../src/cli/${script}.ts`), ...args],
      });
      return { exitCode, out: stdout.toString() + stderr.toString() };
    };
    expect(run("backup", "--from", dataDir, "--to", into).out).toContain("1 threads, 2 messages");
    const path = join(into, readdirSync(into)[0] ?? "");
    expect(run("backup", "--verify", path).exitCode).toBe(0);
    const target = join(tempDir(), "restored");
    expect(run("restore", "--from", path, "--to", target).out).toContain("Restored 1 threads");
    expect(run("restore", "--from", path, "--to", target).exitCode).toBe(1);
    expect(run("backup", "--from", "/nowhere", "--to", into).exitCode).toBe(1);
  });
});
