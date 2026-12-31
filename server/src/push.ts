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
}

type Send = (subscription: PushSubscriptionRow, payload: string) => Promise<void>;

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
        await webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, payload, {
          vapidDetails: { subject: options.contact, ...keys },
          TTL: DAY,
          urgency: "high",
          timeout: 10_000,
        });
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
   * Sends to every device of the person's. A device that stays gone through every try is
   * forgotten. Never throws: nobody waits for it.
   */
  async notify(notice: Notice): Promise<void> {
    const payload = JSON.stringify({ ...notice, body: notice.body.slice(0, 300) });
    await Promise.all(this.#readDevices().map((to) => this.#deliver(to, payload)));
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
    for (let tries = 0; !signal.aborted; tries++) {
      let status: number | undefined;
      try {
        await this.#send(to, payload);
        return;
      } catch (error) {
        status = (error as { statusCode?: number }).statusCode;
      }
      const gone = status === 404 || status === 410;
      // Our own mistake, such as a payload it will not take, is the same every time.
      const passing = gone || status === undefined || status === 429 || status >= 500;
      const wait = this.#retryMs[tries];
      if (passing && wait !== undefined) {
        await sleep(wait, undefined, { signal }).catch(() => {});
        continue;
      }
      if (signal.aborted) return;
      if (gone) this.#forget(to.endpoint);
      // The endpoint's path is a secret; its host is enough to see who refused.
      this.#log.warn(
        { status, service: new URL(to.endpoint).host, forgotten: gone },
        "a push was not delivered",
      );
      return;
    }
  }
}
