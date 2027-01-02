import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Probes } from "../src/separation.ts";
import { HOST, ME, PERSON, PNG, TestDesk, sendKey, testConfig } from "./helpers.ts";

describe("a request from outside the private network", () => {
  test("is refused on every route there is, the page included", async () => {
    const desk = await TestDesk.start();
    for (const [method, url] of [
      ["GET", "/"],
      ["GET", "/chat"],
      ["GET", "/manifest.webmanifest"],
      ["GET", "/api/me"],
      ["GET", "/api/threads"],
      ["GET", "/api/live"],
      ["GET", "/api/bot/health"],
      ["GET", "/nowhere"],
      ["POST", "/api/threads"],
      ["POST", "/api/attachments?name=a.txt"],
    ] as const) {
      const reply = await desk.app.inject({ method, url, headers: { "x-desk": "1" } });
      expect([url, reply.statusCode]).toEqual([url, 401]);
      expect(reply.json().error).toBe("no_identity");
    }
  });

  test("never reaches the handler", async () => {
    const desk = await TestDesk.start();
    const reply = await desk.app.inject({
      method: "POST",
      url: "/api/threads",
      headers: { "x-desk": "1" },
      payload: { text: "let me in", key: sendKey() },
    });
    expect(reply.statusCode).toBe(401);
    expect(desk.app.store.threads(PERSON).threads).toEqual([]);
  });
});

describe("the person", () => {
  test("is let in by the identity the proxy sends, whatever its case", async () => {
    const desk = await TestDesk.start();
    const reply = await desk.app.inject({
      url: "/api/me",
      headers: {
        ...ME,
        "tailscale-user-login": "Sam@Example.com",
        "tailscale-user-name": "=?utf-8?q?S=C3=A1m_Example?=",
      },
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ person: "Sám Example", dev: false });
  });

  test("someone else on the same network is refused", async () => {
    const desk = await TestDesk.start();
    const reply = await desk.app.inject({
      url: "/api/me",
      headers: { "tailscale-user-login": "ash@example.com" },
    });
    expect(reply.statusCode).toBe(403);
  });

  test("an identity sent twice is no identity", async () => {
    const desk = await TestDesk.start();
    await desk.app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = desk.app.server.address() as { port: number };
    const answer = await new Promise<string>((resolve) => {
      void Bun.connect({
        hostname: "127.0.0.1",
        port,
        socket: {
          open: (socket) =>
            void socket.write(
              `GET /api/me HTTP/1.1\r\nHost: ${HOST}\r\nTailscale-User-Login: ash@example.com\r\nTailscale-User-Login: ${PERSON}\r\n\r\n`,
            ),
          data: (socket, data) => {
            resolve(data.toString());
            socket.end();
          },
        },
      });
    });
    expect(answer).toStartWith("HTTP/1.1 401");
  });

  test("a change without the app header is refused, as another site would send it", async () => {
    const desk = await TestDesk.start();
    const reply = await desk.app.inject({
      method: "POST",
      url: "/api/threads",
      headers: ME,
      payload: { text: "from another site", key: sendKey() },
    });
    expect(reply.statusCode).toBe(403);
    expect(reply.json().error).toBe("app_header_required");
    expect(desk.app.store.threads(PERSON).threads).toEqual([]);
  });

  test("may not use the routes of the bot", async () => {
    const desk = await TestDesk.start();
    expect((await desk.person("GET", "/api/bot/health")).statusCode).toBe(403);
  });
});

describe("the bot", () => {
  test("is let in by the credential and may not use the routes of the person", async () => {
    const desk = await TestDesk.start();
    expect((await desk.bot("GET", "/api/bot/health")).statusCode).toBe(200);
    expect((await desk.bot("GET", "/api/threads")).statusCode).toBe(403);
  });

  test("a wrong credential does not fall back to the identity header", async () => {
    const desk = await TestDesk.start();
    for (const authorization of ["Bearer nope", "Basic c2FtOng=", ""]) {
      const reply = await desk.app.inject({ url: "/api/me", headers: { authorization } });
      expect(reply.statusCode).toBe(401);
    }
  });

  test("a changed or removed credential takes effect at once", async () => {
    const desk = await TestDesk.start();
    const file = join(desk.app.config.dataDir, "bot-token");
    writeFileSync(file, "n".repeat(43));
    expect((await desk.bot("GET", "/api/bot/health")).statusCode).toBe(401);
    desk.token = "n".repeat(43);
    expect((await desk.bot("GET", "/api/bot/health")).statusCode).toBe(200);
    rmSync(file);
    expect((await desk.bot("GET", "/api/bot/health")).statusCode).toBe(401);
  });

  test("the credential is refused through the proxy", async () => {
    const desk = await TestDesk.start();
    for (const via of [{ "x-forwarded-for": "100.64.0.9" }, ME]) {
      const reply = await desk.app.inject({
        url: "/api/bot/health",
        headers: { authorization: `Bearer ${desk.token}`, ...via },
      });
      expect(reply.json().error).toBe("local_only");
    }
  });
});

describe("another site open in the person's browser", () => {
  const ask = async (headers: Record<string, string>, url = "/api/threads", method = "GET") => {
    const desk = await TestDesk.start();
    const reply = await desk.app.inject({
      method: method as "GET",
      url,
      headers: { ...ME, ...headers },
      ...(method === "POST" ? { payload: { text: "hello", key: sendKey() } } : {}),
    });
    return [reply.statusCode, reply.statusCode < 400 ? "" : reply.json().error];
  };

  test.each(["cross-site", "same-site"])("may not read anything: %s", async (site) => {
    for (const mode of ["no-cors", "cors", "navigate"]) {
      const headers = {
        "sec-fetch-site": site,
        "sec-fetch-mode": mode,
        "sec-fetch-dest": "document",
      };
      expect(await ask(headers)).toEqual([403, "other_site"]);
    }
    expect(await ask({ "sec-fetch-site": site, "sec-fetch-mode": "no-cors" }, "/chat")).toEqual([
      403,
      "other_site",
    ]);
  });

  test("may lead to the page, though not put it in a frame", async () => {
    const config = testConfig();
    config.clientDir = join(config.dataDir, "../client");
    mkdirSync(config.clientDir);
    writeFileSync(join(config.clientDir, "index.html"), "<p>the page</p>");
    const desk = await TestDesk.start(config);
    const open = async (into: string) => {
      const headers = {
        ...ME,
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": into,
      };
      return (await desk.app.inject({ url: "/chat", headers })).statusCode;
    };
    expect(await open("document")).toBe(200);
    expect(await open("iframe")).toBe(403);
  });

  describe("and an attachment", () => {
    const TAB = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
    const SITES = ["same-origin", "none", "same-site", "cross-site"];
    const withFiles = async () => {
      const desk = await TestDesk.start();
      const ids = [];
      for (const [name, body] of [
        ["notes.md", "# Notes"],
        ["photo.png", PNG],
        ["paper.pdf", "%PDF-1.7"],
        ["page.html", "<script>alert(1)</script>"],
      ] as const) {
        ids.push((await desk.file(name, Buffer.from(body))).id);
      }
      const ask = (id: string | undefined, headers: Record<string, string>, method = "GET") =>
        desk.app.inject({
          method: method as "GET",
          url: `/api/attachments/${id}`,
          headers: { ...ME, ...headers },
        });
      return { ids, ask };
    };

    test.each(SITES)("opens in a tab of its own, and can run nothing there: %s", async (site) => {
      const { ids, ask } = await withFiles();
      for (const id of ids) {
        const { statusCode, headers } = await ask(id, { ...TAB, "sec-fetch-site": site });
        expect(statusCode).toBe(200);
        expect(headers["x-content-type-options"]).toBe("nosniff");
        expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
        const policy = String(headers["content-security-policy"]);
        expect(policy).toStartWith("default-src 'none'");
        expect(policy).not.toContain("script-src");
        // The browser's PDF viewer does not open in a sandbox. Anything else is in one.
        const pdf = headers["content-type"] === "application/pdf";
        expect(policy.endsWith("; sandbox")).toBe(!pdf);
        expect(String(headers["content-type"])).not.toMatch(/html|svg|xml|javascript/);
      }
    });

    test.each(["same-site", "cross-site"])(
      "is not read or framed from a page: %s",
      async (site) => {
        const { ids, ask } = await withFiles();
        for (const how of [
          { "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
          { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" },
          { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" },
          { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" },
          { "sec-fetch-mode": "navigate", "sec-fetch-dest": "embed" },
          { "sec-fetch-mode": "navigate", "sec-fetch-dest": "object" },
          { "sec-fetch-mode": "navigate" },
          { "sec-fetch-dest": "document" },
          {},
        ]) {
          const reply = await ask(ids[0], { ...how, "sec-fetch-site": site } as never);
          expect([how, reply.statusCode]).toEqual([how, 403]);
        }
        expect((await ask(ids[0], { ...TAB, "sec-fetch-site": site }, "HEAD")).statusCode).toBe(
          403,
        );
      },
    );

    test("is the only thing under /api that opens that way", async () => {
      const desk = await TestDesk.start();
      const { thread } = await desk.say("private");
      const headers = { ...ME, ...TAB, "sec-fetch-site": "cross-site" };
      for (const url of [
        "/api/me",
        "/api/threads",
        `/api/threads/${thread}/messages`,
        "/api/search?q=private",
        "/api/live",
        "/api/bot/health",
        "/api/attachments",
        "/api/nowhere",
      ]) {
        const reply = await desk.app.inject({ url, headers });
        expect([url, reply.json().error]).toEqual([url, "other_site"]);
      }
      const upload = await desk.app.inject({
        method: "POST",
        url: "/api/attachments?name=a.txt",
        headers: { ...headers, "x-desk": "1" },
        payload: Buffer.from("a"),
      });
      expect(upload.json().error).toBe("other_site");
    });
  });

  test("the page itself may ask, and so may an address typed by hand", async () => {
    for (const site of ["same-origin", "none"]) {
      expect(await ask({ "sec-fetch-site": site, "sec-fetch-mode": "cors" })).toEqual([200, ""]);
    }
  });

  test.each([
    ["https://evil.example", 403],
    ["https://desk.example.com.evil.example", 403],
    ["https://desk.example.com:8443", 403],
    ["null", 403],
    [`https://${HOST}`, 201],
  ])("a change from the origin %s gets %d", async (origin, status) => {
    const [got] = await ask({ origin, "x-desk": "1" }, "/api/threads", "POST");
    expect(got).toBe(status);
  });

  test("a hostile name pointed at the proxy finds nothing", async () => {
    for (const host of ["evil.example", `${HOST}:8443`, "localhost", ""]) {
      expect(await ask({ host })).toEqual([403, "wrong_host"]);
      expect(await ask({ host, "x-desk": "1" }, "/api/threads", "POST")).toEqual([
        403,
        "wrong_host",
      ]);
    }
    expect(await ask({ host: HOST.toUpperCase() })).toEqual([200, ""]);
  });
});

test("a route that names nobody lets nobody in", async () => {
  const { registerGateway } = await import("../src/auth.ts");
  const { default: Fastify } = await import("fastify");
  const app = Fastify();
  let ran = false;
  registerGateway(app, {
    probes: new Probes(),
    mode: testConfig().auth,
    botToken: () => "x".repeat(40),
  });
  app.get("/forgotten", () => {
    ran = true;
    return "open";
  });
  for (const headers of [ME, { authorization: `Bearer ${"x".repeat(40)}` }]) {
    expect((await app.inject({ url: "/forgotten", headers })).statusCode).toBe(403);
  }
  expect(ran).toBe(false);
});

describe("development mode", () => {
  const dev = () => testConfig({ DESK_DEV: "1", DESK_ALLOWED_IDENTITY: "" });

  test("lets this machine in and says so to the page", async () => {
    const desk = await TestDesk.start(dev());
    const reply = await desk.app.inject({ url: "/api/me", headers: { host: "localhost:4380" } });
    expect(reply.json()).toMatchObject({ dev: true });
  });

  test("refuses another host name and anything that came through a proxy", async () => {
    const desk = await TestDesk.start(dev());
    for (const headers of [
      { host: "desk.example.com" },
      { host: "localhost", "x-forwarded-for": "100.64.0.9" },
    ]) {
      expect((await desk.app.inject({ url: "/api/me", headers })).statusCode).toBe(403);
    }
  });
});
