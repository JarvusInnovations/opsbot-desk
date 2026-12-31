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
  readonly #log: FastifyBaseLogger;
  readonly #send: Send;

  constructor(options: { store: Store; log: FastifyBaseLogger; contact: string; send?: Send }) {
    this.#store = options.store;
    this.#log = options.log;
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
  }

  /** Sends to every device. A device whose subscription has ended is forgotten. */
  async notify(notice: Notice): Promise<void> {
    const payload = JSON.stringify({ ...notice, body: notice.body.slice(0, 300) });
    await Promise.all(
      this.#store.pushSubscriptions().map(async (subscription) => {
        try {
          await this.#send(subscription, payload);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            this.#store.removePushSubscription(subscription.endpoint);
            return;
          }
          // The endpoint's path is a secret; its host is enough to see who refused.
          this.#log.warn(
            { status, service: new URL(subscription.endpoint).host },
            "a push was not delivered",
          );
        }
      }),
    );
  }
}
