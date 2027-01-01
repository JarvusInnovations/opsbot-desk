import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyBaseLogger } from "fastify";
import * as webpush from "web-push";
import type { PushSubscriptionRow, Store } from "./store/store.ts";

/*
 * Web Push (RFC 8030, 8291 and 8292). The keys live in the store, so a restored Desk still
 * reaches the devices that subscribed to it.
 */

export interface Notice {
  title: string;
  body: string;
  /** Where tapping it goes, a path in the app. */
  path: string;
  /** A newer notice with the same tag takes the place of an older one. */
  tag: string;
  /** For one about a thread: the message it tells of, and where that landed in the log. */
  thread?: string;
  message?: string;
  landed?: number;
}

/** Returns the status the push service answered with. Throws a refusal, with its `statusCode`. */
type Send = (subscription: PushSubscriptionRow, payload: string) => Promise<number>;

const DAY = 24 * 60 * 60;
/**
 * When to try a refused push again. A push service can answer 410, "gone", for a subscription that
 * is seconds old and take it a moment later, so one 410 says nothing about the device.
 */
const RETRY_MS = [1000, 4000, 15_000, 60_000];

/** Whether an address can be a browser vendor's push service. */
export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const { hostname } = url;
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    hostname.includes(".") &&
    !hostname.includes(":") &&
    !/^[\d.]+$/.test(hostname) &&
    !/\.(local|localhost|internal|ts\.net)$/.test(hostname)
  );
}

export class Push {
  readonly publicKey: string;
  readonly #store: Store;
  readonly #person: string;
  readonly #log: FastifyBaseLogger;
  readonly #send: Send;
  readonly #retryMs: number[];
  readonly #closing = new AbortController();
  /** The person's devices as last read, for when the store can no longer be. */
  #devices: PushSubscriptionRow[] = [];

  constructor(options: {
    store: Store;
    /** The one identity let in now. Devices of any other are sent nothing. */
    person: string;
    log: FastifyBaseLogger;
    contact: string;
    send?: Send;
    retryMs?: number[];
  }) {
    this.#store = options.store;
    this.#person = options.person;
    this.#log = options.log;
    this.#retryMs = options.retryMs ?? RETRY_MS;
    const saved = this.#store.meta("vapid");
    const keys = saved
      ? (JSON.parse(saved) as { publicKey: string; privateKey: string })
      : webpush.generateVAPIDKeys();
    if (!saved) this.#store.setMeta("vapid", JSON.stringify(keys));
    this.publicKey = keys.publicKey;
    this.#send =
      options.send ??
      (async ({ endpoint, p256dh, auth }, payload) => {
        const { statusCode } = await webpush.sendNotification(
          { endpoint, keys: { p256dh, auth } },
          payload,
          {
            vapidDetails: { subject: options.contact, ...keys },
            TTL: DAY,
            urgency: "high",
            timeout: 10_000,
          },
        );
        return statusCode;
      });
    this.#readDevices();
  }

  /** The devices to tell, as the store has them or, when it cannot be read, as it last had them. */
  #readDevices(): PushSubscriptionRow[] {
    try {
      this.#devices = this.#store.pushSubscriptions(this.#person);
    } catch (error) {
      this.#log.error(error, "the devices to tell could not be read");
    }
    return this.#devices;
  }

  /**
   * Sends to every device of the person's, whatever pages are open: only the device knows whether
   * the person is looking, and its worker decides (client/public/sw.js). A device that stays gone
   * through every try is forgotten. Never throws: nobody waits for it.
   *
   * Every try leaves one line in the log with its outcome, and so does having nobody to tell. No
   * line says what the notice was about.
   */
  async notify(notice: Notice): Promise<void> {
    const payload = JSON.stringify({ ...notice, body: notice.body.slice(0, 300) });
    const devices = this.#readDevices();
    if (devices.length === 0) {
      this.#log.info({ outcome: "no devices" }, "push: notifications are on nowhere");
    }
    await Promise.all(devices.map((to) => this.#deliver(to, payload)));
  }

  #forget(endpoint: string): void {
    try {
      this.#store.removePushSubscription(endpoint);
    } catch (error) {
      this.#log.error(error, "a device that is gone could not be forgotten");
    }
  }

  /** Gives up what is still being tried, so nothing touches the store after it closes. */
  close(): void {
    this.#closing.abort();
  }

  async #deliver(to: PushSubscriptionRow, payload: string): Promise<void> {
    const { signal } = this.#closing;
    // The endpoint's path is a secret. Its host says who was asked, and the start of its hash tells
    // one device from another.
    const service = new URL(to.endpoint).host;
    const device = createHash("sha256").update(to.endpoint).digest("hex").slice(0, 8);
    for (let tries = 0; ; tries++) {
      const about = { service, device, try: tries + 1 };
      let status: number | undefined;
      let reason: string | undefined;
      try {
        status = await this.#send(to, payload);
        this.#log.info({ outcome: "sent", status, ...about }, "push: the service took it");
        return;
      } catch (error) {
        status = (error as { statusCode?: number }).statusCode;
        // With no answer at all, the kind of network error is all there is to say.
        if (status === undefined) reason = (error as { code?: string }).code ?? "no answer";
      }
      const gone = status === 404 || status === 410;
      // Our own mistake, such as a payload it will not take, is the same every time.
      const passing = gone || status === undefined || status === 429 || status >= 500;
      const wait = this.#retryMs[tries];
      if (passing && wait !== undefined && !signal.aborted) {
        this.#log.info(
          { outcome: "refused", status, reason, ...about, again_in_ms: wait },
          "push: not taken yet",
        );
        await sleep(wait, undefined, { signal }).catch(() => {});
        if (!signal.aborted) continue;
      }
      if (signal.aborted) {
        this.#log.warn(
          { outcome: "given up", status, reason, ...about },
          "push: the server stopped before it was taken",
        );
        return;
      }
      if (gone) this.#forget(to.endpoint);
      this.#log.warn(
        { outcome: gone ? "gone, removed" : "failed", status, reason, ...about },
        "push: not delivered",
      );
      return;
    }
  }
}
