import { describe, expect, test } from "bun:test";
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import * as webpush from "web-push";
import type { Message } from "../src/api.ts";
import { Push, isPushEndpoint } from "../src/push.ts";
import { ME, PERSON, TestDesk, testConfig } from "./helpers.ts";

const subscription = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
});

describe("who is told", () => {
  test("an answer is pushed to every device and opens its thread; a step is not", async () => {
    const desk = await TestDesk.start();
    for (const device of ["phone", "laptop"]) {
      const reply = await desk.person(
        "PUT",
        "/api/push",
        subscription(`https://push.example.com/${device}`),
      );
      expect(reply.statusCode).toBe(204);
    }
    const asked = await desk.say("When does the ferry leave?");
    await desk.post(asked, { step: "Reading the timetable" });
    expect(desk.pushed).toEqual([]);
    const answer = (await desk.post(asked, { text: "At noon." })).json() as Message;
    expect(desk.pushed.map((sent) => sent.endpoint).toSorted()).toEqual([
      "https://push.example.com/laptop",
      "https://push.example.com/phone",
    ]);
    expect<unknown>(desk.pushed[0]?.payload).toEqual({
      title: "When does the ferry leave?",
      body: "At noon.",
      path: `/chat/${asked.thread}`,
      tag: asked.thread,
      thread: asked.thread,
      message: answer.id,
      landed: answer.landed,
    });
  });

  test("an answer is pushed once, whatever pages follow the Desk at the time", async () => {
    const desk = await TestDesk.start();
    await desk.person("PUT", "/api/push", subscription("https://push.example.com/a"));
    const first = await desk.say("With no page open");
    await desk.post(first, { text: "One" });
    expect(desk.pushed).toHaveLength(1);

    // The server cannot tell a page that is looked at from one left open behind another, so an open
    // page holds back nothing.
    await desk.app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = desk.app.server.address() as { port: number };
    const abort = new AbortController();
    const page = await fetch(`http://127.0.0.1:${port}/api/live`, {
      headers: { ...ME, accept: "text/event-stream" },
      signal: abort.signal,
    });
    expect(page.status).toBe(200);
    await desk.post(await desk.say("With a page open"), { text: "Two" });
    abort.abort();
    expect(desk.pushed.map((sent) => sent.payload.body)).toEqual(["One", "Two"]);
  });

  test("a device that refuses holds up none of the person's others", async () => {
    const desk = await TestDesk.start();
    for (const device of ["laptop", "phone", "tablet"]) {
      await desk.person("PUT", "/api/push", subscription(`https://push.example.com/${device}`));
    }
    desk.pushFails = [413];
    await desk.post(await desk.say("Hello"), { text: "One" });
    expect(desk.pushed).toHaveLength(2);
    expect(desk.pushLog.map((line) => line.outcome).toSorted()).toEqual(["failed", "sent", "sent"]);
  });

  test("every try is in the log with its outcome, and never what it said", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Secret question");
    await desk.post(asked, { text: "Secret answer" });
    await desk.person("PUT", "/api/push", subscription("https://push.example.com/secret-path"));
    const answer = async (...fails: number[]) => {
      desk.pushFails = fails;
      await desk.post(asked, { text: "Secret answer" });
      await Bun.sleep(40);
    };
    await answer(503);
    await answer(413);
    await answer(410, 410, 410, 410);
    const about = { service: "push.example.com", device: expect.stringMatching(/^[0-9a-f]{8}$/) };
    const line = (level: string, outcome: string, status: number, count: number) =>
      expect.objectContaining({ level, outcome, status, try: count, ...about });
    expect(desk.pushLog).toEqual([
      expect.objectContaining({ outcome: "no devices" }),
      line("info", "refused", 503, 1),
      line("info", "sent", 201, 2),
      line("warn", "failed", 413, 1),
      line("info", "refused", 410, 1),
      line("info", "refused", 410, 2),
      line("info", "refused", 410, 3),
      line("warn", "gone, removed", 410, 4),
    ]);
    expect(JSON.stringify(desk.pushLog)).not.toMatch(/secret/i);
    expect(JSON.stringify(desk.pushLog)).not.toContain(asked.thread);
  });

  test("a device and the key it subscribed with outlast a restart", async () => {
    const config = testConfig();
    const before = await TestDesk.start(config);
    await before.person("PUT", "/api/push", subscription("https://push.example.com/a"));
    const { publicKey } = before.app.push;
    await before.app.close();
    const desk = await TestDesk.start(config);
    expect(desk.app.push.publicKey).toBe(publicKey);
    await desk.post(await desk.say("Hello"), { text: "Still here." });
    expect(desk.pushed).toHaveLength(1);
  });

  test("a push cut off by a restart says so", async () => {
    const desk = await TestDesk.start();
    const lines: object[] = [];
    const log = { info: () => {}, warn: (line: object) => void lines.push(line) };
    desk.app.store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    const push = new Push({
      store: desk.app.store,
      person: PERSON,
      log: log as unknown as typeof desk.app.log,
      contact: "https://example.com",
      retryMs: [60_000],
      send: () => Promise.reject(Object.assign(new Error("no"), { code: "ECONNRESET" })),
    });
    const sending = push.notify({ title: "a", body: "b", path: "/", tag: "c" });
    await Bun.sleep(5);
    push.close();
    await sending;
    expect(lines).toMatchObject([{ outcome: "given up", reason: "ECONNRESET", try: 1 }]);
  });

  test.each([
    ["a new device is refused as gone at first", [410, 410], 1, 1],
    ["the service is busy for a while", [503, 429, 500], 1, 1],
    ["a device stays gone", [410, 410, 410, 410], 0, 0],
    ["the service stays down", [500, 500, 500, 500], 0, 1],
    ["our message is refused", [413], 0, 1],
  ])("when %s", async (_, answers, delivered, kept) => {
    const desk = await TestDesk.start();
    await desk.person("PUT", "/api/push", subscription("https://push.example.com/a"));
    const asked = await desk.say("Hello");
    desk.pushFails = [...answers];
    await desk.post(asked, { text: "One" });
    await Bun.sleep(40);
    expect(desk.pushed).toHaveLength(delivered);
    expect(desk.app.store.pushSubscriptions(PERSON)).toHaveLength(kept);
    expect(desk.pushFails).toEqual([]);
  });

  test("a device of an identity let in before is sent nothing", async () => {
    const config = testConfig();
    const before = await TestDesk.start({
      ...config,
      auth: {
        ...(config.auth as { kind: "proxy" } & typeof config.auth),
        allowed: "ash@example.com",
      },
    } as typeof config);
    before.app.store.addPushSubscription("ash@example.com", {
      endpoint: "https://push.example.com/old",
      p256dh: "x",
      auth: "y",
    });
    await before.app.close();
    const desk = await TestDesk.start(config);
    await desk.person("PUT", "/api/push", subscription("https://push.example.com/new"));
    await desk.post(await desk.say("Hello"), { text: "Private." });
    expect(desk.pushed.map((sent) => sent.endpoint)).toEqual(["https://push.example.com/new"]);
  });

  test("a subscription is taken as a browser writes it, and with nothing else in it", async () => {
    const desk = await TestDesk.start();
    const whole = subscription("https://push.example.com/a");
    const put = async (body: object) => (await desk.person("PUT", "/api/push", body)).statusCode;
    expect(await put({ ...whole, expirationTime: null })).toBe(204);
    expect(await put({ ...whole, person: "ash@example.com" })).toBe(400);
    expect(await put({ ...whole, keys: { ...whole.keys, extra: "x" } })).toBe(400);
  });

  test("turning it off forgets the device", async () => {
    const desk = await TestDesk.start();
    const endpoint = "https://push.example.com/a";
    await desk.person("PUT", "/api/push", subscription(endpoint));
    await desk.person("DELETE", "/api/push", { endpoint });
    expect(desk.app.store.pushSubscriptions(PERSON)).toEqual([]);
  });

  test.each([
    "http://push.example.com/a",
    "https://localhost/a",
    "https://127.0.0.1/a",
    "https://[::1]/a",
    "https://router.local/a",
    "https://push.example.com:8443/a",
    "file:///etc/passwd",
  ])("refuses %s as a push service", async (endpoint) => {
    expect(isPushEndpoint(endpoint)).toBe(false);
    const desk = await TestDesk.start();
    const reply = await desk.person("PUT", "/api/push", subscription(endpoint));
    expect(reply.statusCode).toBe(400);
  });
});

test("on this runtime a push is encrypted for the browser and signed for its service", () => {
  // The browser's half of RFC 8291, done here by hand, so nothing of the library checks itself.
  const browser = createECDH("prime256v1");
  const browserKey = browser.generateKeys();
  const auth = randomBytes(16);
  const vapid = webpush.generateVAPIDKeys();
  const { headers, body } = webpush.generateRequestDetails(
    {
      endpoint: "https://push.example.com/send/1",
      keys: { p256dh: browserKey.toString("base64url"), auth: auth.toString("base64url") },
    },
    "At noon.",
    { vapidDetails: { subject: "https://example.com", ...vapid } },
  );
  const sealed = Buffer.from(body as unknown as Uint8Array);
  const salt = sealed.subarray(0, 16);
  const keyLength = sealed[20] ?? 0;
  const serverKey = sealed.subarray(21, 21 + keyLength);
  const text = sealed.subarray(21 + keyLength);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), browserKey, serverKey]);
  const ikm = Buffer.from(hkdfSync("sha256", browser.computeSecret(serverKey), auth, info, 32));
  const derive = (label: string, length: number) =>
    Buffer.from(hkdfSync("sha256", ikm, salt, `Content-Encoding: ${label}\0`, length));
  const cipher = createDecipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
  cipher.setAuthTag(text.subarray(-16));
  const plain = Buffer.concat([cipher.update(text.subarray(0, -16)), cipher.final()]);
  expect(plain.subarray(0, plain.lastIndexOf(2)).toString()).toBe("At noon.");

  const token = /t=([^,]+)/.exec(String(headers.Authorization))?.[1] ?? "";
  const [head, claims, signature] = token.split(".") as [string, string, string];
  const point = Buffer.from(vapid.publicKey, "base64url");
  const key = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
  const signed = Buffer.from(`${head}.${claims}`);
  const options = { key, dsaEncoding: "ieee-p1363" as const };
  expect(verify("sha256", signed, options, Buffer.from(signature, "base64url"))).toBe(true);
  expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
    aud: "https://push.example.com",
    sub: "https://example.com",
  });
});
