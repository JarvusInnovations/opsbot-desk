import { api } from "./api.ts";

/** Whether this device can be told about an answer while the page is closed. */
export type PushState =
  /** An iPhone or iPad gives a page push only once it is on the home screen. */
  "install-first" | "unsupported" | "blocked" | "off" | "on";

const isApple = () =>
  /iPhone|iPad/u.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia("(display-mode: standalone)").matches;

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (character) => character.codePointAt(0) ?? 0);
}

const sameKey = (subscription: PushSubscription, key: string) => {
  const used = subscription.options.applicationServerKey;
  const wanted = keyBytes(key);
  return used !== null && new Uint8Array(used).every((byte, i) => byte === wanted[i]);
};

export async function pushState(key: string): Promise<PushState> {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    return isApple() && !isInstalled() ? "install-first" : "unsupported";
  }
  const worker = await navigator.serviceWorker.register("/sw.js");
  if (Notification.permission === "denied") {
    return "blocked";
  }
  const subscription = await worker.pushManager.getSubscription();
  if (!subscription || !sameKey(subscription, key)) {
    return "off";
  }
  // Browsers renew subscriptions quietly, so the server is told again each time the page opens.
  await api.subscribe(subscription.toJSON());
  return "on";
}

/** Asks the person and subscribes. Call it only from a tap: browsers ignore it otherwise. */
export async function turnOnPush(key: string): Promise<PushState> {
  if ((await Notification.requestPermission()) !== "granted") {
    return Notification.permission === "denied" ? "blocked" : "off";
  }
  const worker = await navigator.serviceWorker.ready;
  const old = await worker.pushManager.getSubscription();
  if (old && !sameKey(old, key)) {
    await old.unsubscribe();
  }
  const subscription = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(key),
  });
  await api.subscribe(subscription.toJSON());
  return "on";
}

export async function turnOffPush(): Promise<PushState> {
  const worker = await navigator.serviceWorker.ready;
  const subscription = await worker.pushManager.getSubscription();
  if (subscription) {
    await api.unsubscribe(subscription.endpoint);
    await subscription.unsubscribe();
  }
  return "off";
}
