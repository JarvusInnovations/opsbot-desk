import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeBackup, restoreBackup, verifyBackup } from "../src/backup.ts";
import { runNightly } from "../src/nightly.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import {
  HOST,
  ME,
  TestDesk,
  tempDir,
  testConfig,
  withoutArchive,
  withoutBotStarts,
  withoutNames,
  withoutOwedWorkers,
  withoutPads,
  withoutReadEnds,
  withoutCalendar,
  withoutLooks,
  withoutOwedWakes,
  withoutSentLines,
  withoutWorkReports,
  withoutRecords,
  withoutActs,
  withoutWorkReferences,
} from "./helpers.ts";
import { packed } from "./pack.ts";

const FILES = {
  "index.html": "<h1>Fares</h1>",
  "css/site.css": "h1 { color: red }",
  "own.woff2": "font",
  "data.json": "{}",
  "drawing.svg": "<svg/>",
  "paper.pdf": "%PDF-1.7",
  "odd name #1.xyz": "?",
  "more/index.html": "<h1>More</h1>",
  "empty.txt": "",
};
const send = (desk: TestDesk, body: Buffer) => desk.bot("POST", "/api/bot/pages", body);
async function withPage(files: Record<string, string> = FILES, config = testConfig()) {
  const desk = await TestDesk.start(config);
  const reply = await send(desk, packed("Fares", files));
  expect(reply.statusCode).toBe(201);
  return { desk, page: reply.json() as { id: string; title: string; files: number; size: number } };
}
const onDisk = (desk: TestDesk) => readdirSync(join(desk.app.config.dataDir, "attachments"));
const nightly = (desk: TestDesk, backupDir: string | null = null) => {
  const { store, blobs, checks, push, log } = desk.app;
  const rest = { at: 0, backupDir, backupKeep: 2, wakeFile: null };
  return runNightly({ store, blobs, checks, push, log, ...rest });
};

describe("a page", () => {
  test("is posted on a message, once, and counts in the list", async () => {
    const { desk, page } = await withPage();
    expect(page).toEqual({ id: page.id, title: "Fares", files: 9, size: 65 });
    const asked = await desk.say("What does it cost?");
    const posted = (await desk.post(asked, { page: page.id })).json();
    expect(posted).toMatchObject({ page, files: [] });
    expect(posted.landed).not.toBeNull();
    const { threads } = (await desk.person("GET", "/api/threads")).json();
    expect(threads[0].last).toMatchObject({ text: "", files: 1 });
    const again = await desk.post(asked, { page: page.id });
    expect([again.statusCode, again.json().error]).toEqual([400, "invalid"]);
    expect((await desk.post(asked, { page: "0".repeat(20) })).statusCode).toBe(400);
    expect((await desk.post(asked, { text: "No page." })).json().page).toBeNull();
  });

  test("is not the person's to send", async () => {
    const desk = await TestDesk.start();
    const reply = await desk.person("POST", "/api/bot/pages", packed("Fares", FILES));
    expect(reply.statusCode).toBe(403);
  });

  const many = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [i ? `${i}.txt` : "index.html", "x"]));
  const one = (path: string) => packed("Fares", { "index.html": "x", [path]: "x" });
  const MB = 1024 * 1024;
  const sizes = (...all: number[]) =>
    packed(
      "Fares",
      {},
      { files: all.map((size, i) => ({ path: i ? `${i}` : "index.html", size })) },
    );
  test.each([
    ["no index", packed("Fares", { "page.html": "x" })],
    ["an index only further down", packed("Fares", { "a/index.html": "x" })],
    ["no title", packed(" \u0000 ", FILES)],
    ["no files", packed("Fares", {})],
    ["too many files", packed("Fares", many(501))],
    ["a path that leads out", one("../out.txt")],
    ["a path that leads out from within", one("a/../../out.txt")],
    ["a path from the root", one("/etc/passwd")],
    ["a Windows path", one("a\\b.txt")],
    ["a path with an empty part", one("a//b.txt")],
    ["a path that stays where it is", one("./b.txt")],
    ["a control character", one("a\nb.txt")],
    ["a character that turns the text round", one("a\u202Egpj.exe")],
    [
      "a path twice, written two ways",
      packed("Fares", { "index.html": "x", é: "x", "e\u0301": "x" }),
    ],
    ["a file over the limit", sizes(1, 25 * MB + 1)],
    ["too much in all", sizes(1, 25 * MB, 25 * MB)],
    ["a size that is none", sizes(-1)],
    ["less than it lists", packed("Fares", FILES).subarray(0, -1)],
    ["more than it lists", Buffer.concat([packed("Fares", FILES), Buffer.from("x")])],
    ["no list", Buffer.from("<h1>Fares</h1>\n")],
    ["a list that never ends", Buffer.alloc(1024 * 1024 + 10, "x")],
    ["nothing", Buffer.from("null\n")],
  ])("with %s is refused, and nothing of it is kept", async (_, body) => {
    const desk = await TestDesk.start();
    const reply = await send(desk, body);
    expect([reply.statusCode, reply.json().error]).toEqual([400, "page_refused"]);
    expect(onDisk(desk)).toEqual([]);
  });

  test("of 500 files fits, and one there is no room for is refused whole", async () => {
    const { desk, page } = await withPage(many(500), testConfig({ DESK_MAX_STORAGE_MB: "1" }));
    expect(page.files).toBe(500);
    const big = packed("Big", { "index.html": "x", "a.txt": "a".repeat(MB) });
    expect((await send(desk, big)).statusCode).toBe(507);
    expect(onDisk(desk)).toHaveLength(500);
    // What a page takes up is not there for attachments either.
    expect((await desk.upload("a.txt", Buffer.alloc(MB - 100, "a"))).statusCode).toBe(507);
  });

  test("that was never posted is gone after a day, and one that was stays over a restart", async () => {
    const { desk, page } = await withPage();
    const asked = await desk.say("And?");
    await desk.post(asked, { page: page.id });
    await send(desk, packed("Never sent", { "index.html": "x" }));
    expect(onDisk(desk)).toHaveLength(10);
    const db = new Database(join(desk.app.config.dataDir, "desk.sqlite"));
    db.run("UPDATE pages SET created_at = '2020-01-01T00:00:00.000Z'");
    db.close();
    expect(await nightly(desk)).toMatchObject([{ ok: true }]);
    expect(onDisk(desk)).toHaveLength(9);
    await desk.app.close();
    const next = await TestDesk.start(desk.app.config);
    expect((await next.person("GET", `/pages/${page.id}/`)).body).toBe(FILES["index.html"]);
  });
});

describe("a backup", () => {
  test("holds the pages, and a restore serves them", async () => {
    const { desk, page } = await withPage();
    await desk.post(await desk.say("And?"), { page: page.id });
    const { path, manifest } = await makeBackup(desk.app.config.dataDir, tempDir());
    expect(manifest).toMatchObject({ attachments: 9, pages: 1 });
    const target = join(tempDir(), "restored");
    await restoreBackup(path, target);
    const restored = await TestDesk.start(testConfig({ DESK_DATA_DIR: target }));
    for (const [name, body] of Object.entries(FILES)) {
      const at = name.split("/").map(encodeURIComponent).join("/");
      expect((await restored.person("GET", `/pages/${page.id}/${at}`)).body).toBe(body);
    }

    const [first = ""] = readdirSync(join(path, "attachments"));
    writeFileSync(join(path, "attachments", first), "changed");
    expect(await verifyBackup(path)).toEqual([`attachment ${first} is damaged`]);
    rmSync(join(desk.app.config.dataDir, "attachments", first));
    expect(await nightly(desk, tempDir())).toMatchObject([{ ok: false }, { ok: false }]);
  });

  test("from before there were pages is whole, and is brought up to date", async () => {
    const desk = await TestDesk.start();
    await desk.say("An old one");
    const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
    const db = new Database(join(path, "desk.sqlite"));
    withoutWorkReferences(db);
    withoutActs(db);
    db.run("DROP TABLE page_files");
    db.run("DROP TABLE pages");
    // What came later was not there either.
    withoutBotStarts(db);
    withoutOwedWorkers(db);
    withoutPads(db);
    withoutReadEnds(db);
    withoutArchive(db);
    withoutRecords(db);
    withoutWorkReports(db);
    withoutSentLines(db);
    withoutOwedWakes(db);
    withoutLooks(db);
    withoutCalendar(db);
    for (const table of [
      "done_cards",
      "decision_answers",
      "decisions",
      "owed_nudges",
      "owed",
      "your_step_answers",
      "your_steps",
      "card_answers",
      "ask_answers",
      "asks",
      "mentions",
      "item_references",
      "work",
    ]) {
      db.run(`DROP TABLE ${table}`);
    }
    db.run("DROP INDEX changes_of_steps");
    withoutNames(db);
    db.run(`PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("page_files"))}`);
    db.close();
    const file = join(path, "manifest.json");
    const { pages: _, ...manifest } = await Bun.file(file).json();
    writeFileSync(file, JSON.stringify(manifest));
    expect(await verifyBackup(path)).toEqual([]);
    const target = join(tempDir(), "restored");
    await restoreBackup(path, target);
    const restored = await TestDesk.start(testConfig({ DESK_DATA_DIR: target }));
    expect((await send(restored, packed("Fares", FILES))).statusCode).toBe(201);
  });
});

describe("a view", () => {
  const TAB = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  /** What a browser sends for a document with no origin: as another site, and by name for a font. */
  const OPAQUE: Record<string, string>[] = [
    { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "style" },
    {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "cors",
      "sec-fetch-dest": "font",
      origin: "null",
    },
    { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" },
    { "sec-fetch-site": "cross-site", ...TAB },
  ];
  const get = (desk: TestDesk, url: string, headers: Record<string, string> = {}) =>
    desk.app.inject({ url, headers: { ...ME, ...headers } });

  const policyOf = (headers: Record<string, unknown>) =>
    Object.fromEntries(
      String(headers["content-security-policy"])
        .split("; ")
        .map((part) => [part.split(" ")[0], part.split(" ").slice(1).join(" ")]),
    );
  const policy = (base: string) => {
    const own = `${HOST}${base} data: blob:`;
    return {
      sandbox: "allow-scripts allow-forms allow-popups allow-modals allow-downloads",
      "default-src": "'none'",
      "script-src": `${own} 'unsafe-inline'`,
      "style-src": `${own} 'unsafe-inline'`,
      "img-src": own,
      "font-src": own,
      "media-src": own,
      "connect-src": "'none'",
      "form-action": "'none'",
      "frame-src": "'none'",
      "base-uri": "'none'",
      "frame-ancestors": "'self'",
    };
  };

  test.each([
    ["", "text/html; charset=utf-8", "inline"],
    ["index.html", "text/html; charset=utf-8", "inline"],
    ["more/", "text/html; charset=utf-8", "inline"],
    ["css/site.css", "text/css; charset=utf-8", "inline"],
    ["own.woff2", "font/woff2", "inline"],
    ["data.json", "application/json", "inline"],
    ["drawing.svg", "image/svg+xml", "inline"],
    ["paper.pdf", "application/octet-stream", "attachment"],
    ["odd%20name%20%231.xyz", "application/octet-stream", "attachment"],
  ])("of a page has its type and no origin: %s", async (path, type, how) => {
    const { desk, page } = await withPage();
    const { statusCode, headers } = await get(desk, `/pages/${page.id}/${path}`);
    expect(statusCode).toBe(200);
    expect(headers["content-type"]).toBe(type);
    expect(headers["content-disposition"]).toStartWith(`${how};`);
    expect(policyOf(headers)).toEqual(policy(`/pages/${page.id}/`));
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    const html = type.startsWith("text/html");
    expect(headers["cross-origin-resource-policy"]).toBe(html ? "same-origin" : "cross-origin");
    for (const from of OPAQUE) {
      expect((await get(desk, `/pages/${page.id}/${path}`, from)).statusCode).toBe(200);
    }
  });

  test("of an attached HTML file is the same, and the raw file stays a download", async () => {
    const desk = await TestDesk.start();
    const html = await desk.file("report.htm", Buffer.from("<script>1</script>"));
    const reply = await get(desk, `/views/${html.id}/`);
    expect([reply.body, reply.headers["content-type"]]).toEqual([
      "<script>1</script>",
      "text/html; charset=utf-8",
    ]);
    expect(policyOf(reply.headers)).toEqual(policy(`/views/${html.id}/`));
    for (const name of ["report.html", "drawing.svg"]) {
      const file = await desk.file(name, Buffer.from("<svg/>"));
      const { headers } = await get(desk, `/api/attachments/${file.id}`, TAB);
      expect(headers["content-disposition"]).toStartWith("attachment;");
      expect(headers["content-type"]).toBe("application/octet-stream");
    }
    // Nothing else that is attached has a view.
    const svg = await desk.file("drawing.svg", Buffer.from("<svg/>"));
    expect((await get(desk, `/views/${svg.id}/`)).statusCode).toBe(404);
  });

  test("has nothing but its own files, and no listing", async () => {
    const { desk, page } = await withPage();
    const other = (await send(desk, packed("Other", { "index.html": "x", "b.txt": "b" }))).json();
    const at = `/pages/${page.id}`;
    for (const url of [
      at,
      `${at}/css/`,
      `${at}/b.txt`,
      `${at}/nowhere`,
      `${at}/..%2f${other.id}%2fb.txt`,
      `${at}/%2e%2e/%2e%2e/desk.sqlite`,
      `${at}/..%5cbot-token`,
      `${at}/index.html%00.txt`,
      `/pages/${"0".repeat(20)}/`,
      "/pages/",
      "/views/",
      `/views/${page.id}/`,
    ]) {
      const { statusCode, headers } = await get(desk, url);
      expect([url, statusCode]).toEqual([url, 404]);
      expect(headers["content-type"]).not.toContain("html");
    }
    // Without its last slash a folder would look for its files one folder up.
    const { statusCode, headers } = await get(desk, `${at}/more`);
    expect([statusCode, headers.location]).toEqual([302, `${at}/more/`]);
  });

  test("gives part of a file to what plays it", async () => {
    const { desk, page } = await withPage({ "index.html": "x", "a.mp4": "0123456789" });
    const reply = await get(desk, `/pages/${page.id}/a.mp4`, { range: "bytes=2-4" });
    expect([reply.statusCode, reply.body]).toEqual([206, "234"]);
  });

  test("is for who may read the thread, at the Desk's own names, and only to be read", async () => {
    const { desk, page } = await withPage();
    const html = await desk.file("report.html", Buffer.from("x"));
    for (const url of [`/pages/${page.id}/`, `/views/${html.id}/`]) {
      const ask = async (headers: Record<string, string>, method = "GET") =>
        (await desk.app.inject({ method: method as "GET", url, headers })).statusCode;
      expect(await ask({ host: HOST })).toBe(401);
      expect(await ask({ ...ME, "tailscale-user-login": "ash@example.com" })).toBe(403);
      expect(await ask({ ...ME, host: "evil.example" })).toBe(403);
      // A site with an origin may not read it. It can only ever ask for one it knows the id of.
      expect(await ask({ ...ME, ...OPAQUE[1], origin: "https://evil.example" })).toBe(403);
      for (const method of ["POST", "PUT", "DELETE"]) {
        for (const headers of [
          { ...ME, "x-desk": "1" },
          { ...ME, ...OPAQUE[1] },
        ]) {
          expect([403, 404]).toContain(await ask(headers, method));
        }
      }
      expect((await desk.bot("GET", url)).statusCode).toBe(200);
    }
  });

  test("is nobody to every other route, read or change", async () => {
    const { desk } = await withPage();
    const { thread, id } = await desk.say("private");
    const file = await desk.file("secret.png.txt", Buffer.from("secret"));
    const routes = [
      ["GET", "/api/me"],
      ["GET", "/api/threads"],
      ["GET", `/api/threads/${thread}`],
      ["GET", `/api/threads/${thread}/messages`],
      ["GET", "/api/search?q=private"],
      ["GET", "/api/live"],
      ["GET", `/api/attachments/${file.id}`],
      ["GET", "/chat"],
      ["GET", "/sw.js"],
      ["POST", "/api/threads"],
      ["POST", "/api/attachments?name=a.txt"],
      ["POST", `/api/threads/${thread}/messages/${id}/stop`],
      ["PUT", `/api/threads/${thread}/read`],
      ["PUT", "/api/push"],
      ["DELETE", "/api/push"],
      ["POST", "/api/bot/pages"],
      ["POST", `/api/approvals/${id}/answer`],
      ["POST", `/api/approvals/${id}/withdraw`],
    ] as const;
    for (const [method, url] of routes) {
      for (const from of [
        ...OPAQUE.slice(0, 3),
        // A browser that does not say where a request started still names its origin.
        { origin: "null" },
        { origin: "https://evil.example" },
      ]) {
        const reply = await desk.app.inject({
          method,
          url,
          headers: { ...ME, "x-desk": "1", ...from },
        });
        expect([method, url, from, reply.statusCode, reply.json().error]).toEqual([
          method,
          url,
          from,
          403,
          "other_site",
        ]);
      }
    }
    expect(desk.app.store.threads("sam@example.com").threads).toHaveLength(1);
  });
});
