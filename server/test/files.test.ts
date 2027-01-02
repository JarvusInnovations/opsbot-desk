import { describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { safeName } from "../src/files.ts";
import { PNG, TestDesk, testConfig } from "./helpers.ts";

const onDisk = (desk: TestDesk) => readdirSync(join(desk.app.config.dataDir, "attachments"));

test("three attachments, two of them images, are all readable by the bot", async () => {
  const desk = await TestDesk.start();
  const notes = Buffer.from("%PDF-1.7 notes");
  const files = [
    await desk.file("before.png", PNG),
    await desk.file("after.png", PNG),
    await desk.file("notes.pdf", notes),
  ];
  await desk.say("Before and after, plus my notes", undefined, { files: files.map((f) => f.id) });
  const { messages } = (await desk.bot("GET", "/api/bot/inbox?since=2020-01-01T00:00:00Z")).json();
  expect(messages[0].files).toMatchObject([
    { name: "before.png", type: "image/png", image: true, size: PNG.length },
    { name: "after.png", type: "image/png", image: true },
    { name: "notes.pdf", type: "application/pdf", image: false },
  ]);
  const got = await Promise.all(
    messages[0].files.map((f: { id: string }) => desk.bot("GET", `/api/attachments/${f.id}`)),
  );
  expect(got.map((reply) => reply.rawPayload)).toEqual([PNG, PNG, notes]);
});

describe("what is refused", () => {
  test.each([
    ["run.exe", Buffer.from("MZ"), 415],
    ["script.sh", Buffer.from("#!/bin/sh"), 415],
    ["no-extension", Buffer.from("x"), 415],
    ["page.png", Buffer.from("<script>alert(1)</script>"), 415],
    ["fake.pdf", Buffer.from("not a pdf"), 415],
    ["empty.txt", Buffer.alloc(0), 400],
  ])("%s", async (name, body, status) => {
    const desk = await TestDesk.start();
    expect((await desk.upload(name, body)).statusCode).toBe(status);
    expect(onDisk(desk)).toEqual([]);
  });

  test("a file over the limit, with nothing of it left on disk", async () => {
    const desk = await TestDesk.start(testConfig({ DESK_MAX_ATTACHMENT_MB: "1" }));
    const reply = await desk.upload("big.txt", Buffer.alloc(1024 * 1024 + 1, "a"));
    expect(reply.statusCode).toBe(413);
    expect(onDisk(desk)).toEqual([]);
    expect((await desk.upload("fits.txt", Buffer.alloc(1024 * 1024, "a"))).statusCode).toBe(201);
  });

  test("a file there is no room left for, saying so, and what is there stays", async () => {
    const env = { DESK_MAX_STORAGE_MB: "1" };
    const desk = await TestDesk.start(testConfig(env));
    const first = await desk.file("first.txt", Buffer.alloc(700 * 1024, "a"));
    const reply = await desk.upload("second.txt", Buffer.alloc(400 * 1024, "a"));
    expect(reply.statusCode).toBe(507);
    expect(reply.json()).toMatchObject({ error: "storage_full" });
    expect(reply.json().message).toContain("1 MB in all");
    expect(onDisk(desk)).toEqual([first.id]);
    await desk.file("small.txt", Buffer.alloc(300 * 1024, "a"));
    expect((await desk.say("words still go")).text).toBe("words still go");
  });

  test("another author's upload, or one from another thread", async () => {
    const desk = await TestDesk.start();
    const bots = (await desk.upload("a.txt", Buffer.from("a"), "bot")).json();
    await expect(desk.say("mine?", undefined, { files: [bots.id] })).rejects.toThrow("missing");
    const file = await desk.file("b.txt", Buffer.from("b"));
    await desk.say("one", undefined, { files: [file.id] });
    await expect(desk.say("two", undefined, { files: [file.id] })).rejects.toThrow(
      "another thread",
    );
  });
});

describe("what is swept at the start", () => {
  const id = (letter: string) => letter.repeat(20);
  const restart = async (desk: TestDesk) => {
    await desk.app.close();
    return TestDesk.start(desk.app.config);
  };

  test("a cut-off upload and a file no attachment names, and nothing else", async () => {
    const desk = await TestDesk.start();
    const file = await desk.file("kept.txt", Buffer.from("x"));
    const dir = join(desk.app.config.dataDir, "attachments");
    for (const name of [`${id("a")}.part`, id("b"), "notes.txt"])
      writeFileSync(join(dir, name), "");
    expect(onDisk(await restart(desk)).toSorted()).toEqual([file.id, "notes.txt"].toSorted());
  });

  test("not the files of a store that has lost track of them all", async () => {
    const desk = await TestDesk.start();
    const dir = join(desk.app.config.dataDir, "attachments");
    for (const name of [`${id("a")}.part`, id("b")]) writeFileSync(join(dir, name), "");
    expect(onDisk(await restart(desk))).toEqual([id("b")]);
  });
});

describe("names", () => {
  test.each([
    ["../../etc/passwd.txt", "passwd.txt"],
    ["..\\..\\boot.txt", "boot.txt"],
    ["/abs/olute.txt", "olute.txt"],
    [".hidden.txt", "hidden.txt"],
    ["a\u0000b\r\n.txt", "ab.txt"],
    ["invoice\u202Etxt.exe", "invoicetxt.exe"],
    ["", "file"],
    ["..", "file"],
  ])("%p becomes %p", (raw, safe) => {
    expect(safeName(raw)).toBe(safe);
  });
  test("a long name keeps its extension", () => {
    const name = safeName(`${"a".repeat(300)}.png`);
    expect(name).toHaveLength(120);
    expect(name).toEndWith(".png");
  });

  test("a name with a path in it is written under the id of the Desk", async () => {
    const desk = await TestDesk.start();
    const file = await desk.file("../../../outside.txt", Buffer.from("x"));
    expect(file.name).toBe("outside.txt");
    expect(onDisk(desk)).toEqual([file.id]);
  });

  test.each(["..%2f..%2fdesk.sqlite", "../bot-token", "%2e%2e/bot-token"])(
    "an address with a path in it finds nothing: %s",
    async (path) => {
      const desk = await TestDesk.start();
      const reply = await desk.person("GET", `/api/attachments/${path}`);
      expect([400, 404]).toContain(reply.statusCode);
    },
  );
});

describe("serving", () => {
  test("an image is shown as what it is and may run nothing", async () => {
    const desk = await TestDesk.start();
    const file = await desk.file('täg "1".png', PNG);
    const { headers } = await desk.person("GET", `/api/attachments/${file.id}`);
    expect(headers["content-type"]).toBe("image/png");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toContain("sandbox");
    expect(headers["content-disposition"]).toBe("inline; filename*=UTF-8''t%C3%A4g%20_1_.png");
  });

  test.each(["page.html", "drawing.svg"])("%s is only a download", async (name) => {
    const desk = await TestDesk.start();
    const file = await desk.file(name, Buffer.from("<script>alert(1)</script>"));
    const { headers } = await desk.person("GET", `/api/attachments/${file.id}`);
    expect(headers["content-type"]).toBe("application/octet-stream");
    expect(headers["content-disposition"]).toStartWith("attachment");
  });

  test("a phone can ask for part of a recording", async () => {
    const desk = await TestDesk.start();
    const file = await desk.file("note.m4a", Buffer.from("0123456789"));
    const part = (range: string) =>
      desk.app.inject({
        url: `/api/attachments/${file.id}`,
        headers: { range, authorization: `Bearer ${desk.token}` },
      });
    const middle = await part("bytes=2-4");
    expect([middle.statusCode, middle.body, middle.headers["content-range"]]).toEqual([
      206,
      "234",
      "bytes 2-4/10",
    ]);
    expect((await part("bytes=-3")).body).toBe("789");
    expect((await part("bytes=7-")).body).toBe("789");
    expect((await part("bytes=99-")).statusCode).toBe(416);
  });
});
