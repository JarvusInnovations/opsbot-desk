import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  chmodSync,
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { makeBackup, pruneBackups, restoreBackup, verifyBackup } from "../src/backup.ts";
import type { CheckResult } from "../src/api.ts";
import { missedNight, nextRun, runNightly } from "../src/nightly.ts";
import { privateDir } from "../src/private.ts";
import { Store } from "../src/store/store.ts";
import { PERSON, PNG, TestDesk, tempDir, testConfig } from "./helpers.ts";

const nightly = (desk: TestDesk, backupDir: string | null = null, backupKeep = 14) =>
  runNightly({
    store: desk.app.store,
    blobs: desk.app.blobs,
    checks: desk.app.checks,
    push: desk.app.push,
    log: desk.app.log,
    at: 210,
    backupDir,
    backupKeep,
    wakeFile: desk.app.config.wakeFile,
  });

async function filled() {
  const desk = await TestDesk.start();
  const file = await desk.file("map.png", PNG);
  const asked = await desk.say("Keep this safe", undefined, { files: [file.id] });
  await desk.post(asked, { step: "Reading" });
  await desk.post(asked, { text: "It is safe." });
  return { desk, asked, file, dataDir: desk.app.config.dataDir };
}

/** Files and directories under a path that another user of the host could open. */
const openToOthers = (path: string): string[] =>
  [path, ...readdirSync(path, { recursive: true }).map((name) => join(path, String(name)))].filter(
    (each) => statSync(each).mode & 0o077,
  );

const DEVICE = { endpoint: "https://push.example.com/a", p256dh: "x", auth: "y" };

/** Writes over the first page of a table in a closed store, as a failing disk would. */
function damage(dataDir: string, table: string): void {
  const file = join(dataDir, "desk.sqlite");
  const db = new Database(file);
  const { rootpage } = db.query("SELECT rootpage FROM sqlite_schema WHERE name = ?").get(table) as {
    rootpage: number;
  };
  const { page_size: size } = db.query("PRAGMA page_size").get() as { page_size: number };
  db.close();
  const disk = openSync(file, "r+");
  writeSync(disk, Buffer.alloc(size, 0xff), 0, size, (rootpage - 1) * size);
  closeSync(disk);
}

describe("the store", () => {
  test("runs with write-ahead logging and private files", async () => {
    const { dataDir } = await filled();
    const db = new Database(join(dataDir, "desk.sqlite"), { readonly: true });
    expect(db.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    db.close();
    expect(openToOthers(dataDir)).toEqual([]);
  });

  test("a directory and files that were open to others are closed at the start", async () => {
    const { desk, dataDir } = await filled();
    await desk.app.close();
    for (const path of [dataDir, join(dataDir, "desk.sqlite"), join(dataDir, "attachments")]) {
      chmodSync(path, 0o777);
    }
    await TestDesk.start(desk.app.config);
    expect(openToOthers(dataDir)).toEqual([]);
  });

  test("a directory that cannot be made private is refused, saying what to do", () => {
    // Every user may write to /tmp, and only its owner may change that.
    if (process.getuid?.() === 0) return;
    expect(() => privateDir("/tmp")).toThrow(/Other users of this host can open \/tmp/);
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

  test("on a store with damaged pages it is still pushed, shown, and followed by a backup try", async () => {
    const before = await filled();
    before.desk.app.store.addPushSubscription(PERSON, DEVICE);
    await before.desk.app.close();
    damage(before.dataDir, "checks");
    const desk = await TestDesk.start(before.desk.app.config);
    const into = tempDir();
    expect(await nightly(desk, into)).toMatchObject([
      { kind: "integrity", ok: false, recorded: false },
      { kind: "backup", ok: false, recorded: false },
    ]);
    expect(desk.pushed.map((sent) => sent.payload.title)).toEqual([
      "The nightly check failed",
      "The backup failed",
    ]);
    expect(desk.pushed[0]?.payload.body).toContain("malformed");
    // A copy of a damaged store is no backup, so nothing is left that looks like one.
    expect(readdirSync(into)).toEqual([]);
    const me = await desk.person("GET", "/api/me");
    expect(me.statusCode).toBe(200);
    expect(me.json().checks).toMatchObject([
      { kind: "integrity", ok: false, recorded: false },
      { kind: "backup", ok: false, recorded: false },
    ]);
    expect((await desk.bot("GET", "/api/bot/health")).statusCode).toBe(200);
  });

  test("damaged messages are found, recorded and pushed", async () => {
    const before = await filled();
    before.desk.app.store.addPushSubscription(PERSON, DEVICE);
    await before.desk.app.close();
    damage(before.dataDir, "steps");
    const desk = await TestDesk.start(before.desk.app.config);
    expect(await nightly(desk)).toMatchObject([{ ok: false, recorded: true }]);
    expect(desk.pushed).toHaveLength(1);
    expect((await desk.person("GET", "/api/me")).json().checks).toMatchObject([{ ok: false }]);
  });

  test("on a store that takes no writes it is a failure, pushed and shown, and the backup is made", async () => {
    const { desk } = await filled();
    const { store } = desk.app;
    store.addPushSubscription(PERSON, DEVICE);
    const { recordCheck } = store;
    store.recordCheck = store.dropUnsentAttachments = () => {
      throw new Error("attempt to write a readonly database");
    };
    const into = tempDir();
    await nightly(desk, into);
    expect(readdirSync(into)).toHaveLength(1);
    expect(desk.pushed.map((sent) => sent.payload.tag)).toEqual([
      "check-integrity",
      "check-backup",
    ]);
    const checks = async () => (await desk.person("GET", "/api/me")).json().checks;
    expect(await checks()).toMatchObject([
      { kind: "integrity", ok: false, recorded: false },
      { kind: "backup", ok: false, recorded: false, detail: expect.stringContaining("2 messages") },
    ]);
    // Once it can be written again, the next night clears it.
    store.recordCheck = recordCheck;
    store.dropUnsentAttachments = () => [];
    await nightly(desk, into);
    expect(await checks()).toMatchObject([{ ok: true }, { ok: true }]);
  });

  test("the devices to tell are remembered for when they cannot be read", async () => {
    const before = await filled();
    before.desk.app.store.addPushSubscription(PERSON, DEVICE);
    await before.desk.app.close();
    const desk = await TestDesk.start(before.desk.app.config);
    desk.app.store.pushSubscriptions = desk.app.store.recordCheck = () => {
      throw new Error("database disk image is malformed");
    };
    await nightly(desk);
    expect(desk.pushed).toHaveLength(1);
  });

  test("a night that was missed or not recorded is made up after a start", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute);
    const last = (when: Date, recorded = true): CheckResult => ({
      kind: "integrity",
      ok: true,
      at: when.toISOString(),
      detail: "",
      recorded,
    });
    expect(missedNight(undefined, at(2, 4), 210)).toBe(true);
    expect(missedNight(last(at(2, 3, 30)), at(2, 4), 210)).toBe(false);
    expect(missedNight(last(at(2, 3, 30), false), at(2, 4), 210)).toBe(true);
    // Half an hour after a night that left no record, the one before it is the last on record.
    expect(missedNight(last(at(1, 3, 30)), at(2, 4), 210)).toBe(true);
    expect(missedNight(last(at(1, 3, 30)), at(2, 3), 210)).toBe(false);
  });

  test("a long wake file is emptied once nothing has been added for an hour", async () => {
    const { desk } = await filled();
    const file = desk.app.config.wakeFile ?? "";
    await desk.wakeLines();
    writeFileSync(file, "x".repeat(99).concat("\n").repeat(700));
    await nightly(desk);
    expect(statSync(file).size).toBe(70_000);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(file, old, old);
    await nightly(desk);
    expect(statSync(file).size).toBe(0);
    expect(statSync(file).mode & 0o077).toBe(0);
    await desk.say("and it goes on");
    await Bun.sleep(50);
    expect(await desk.wakeLines()).toHaveLength(1);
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
    expect(openToOthers(path)).toEqual([]);
    expect(manifest).toMatchObject({ threads: 1, messages: 2, attachments: 1 });
    await desk.say("written after the backup", asked.thread);

    const target = join(tempDir(), "restored");
    await restoreBackup(path, target);
    expect(openToOthers(target)).toEqual([]);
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
