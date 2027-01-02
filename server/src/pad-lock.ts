import type { PadLock } from "./api.ts";
import type { Clock } from "./store/store.ts";

/*
 * Which device edits a pad. In memory only: after a restart nobody holds one, and nobody acts on it.
 */

/** How long a lock lasts after it was last renewed. The page renews it at a keystroke. */
export const LOCK_MS = 2 * 60_000;

interface Held {
  device: string;
  name: string;
  until: number;
  timer: ReturnType<typeof setTimeout>;
}

export class PadLocks {
  readonly #held = new Map<string, Held>();
  readonly #now: Clock;
  readonly #ms: number;
  readonly #changed: (key: string) => void;

  /** `changed` is called when a lock is taken, given up, taken over or has ended, not when renewed. */
  constructor(changed: (key: string) => void, { now = () => new Date(), ms = LOCK_MS } = {}) {
    this.#changed = changed;
    this.#now = now;
    this.#ms = ms;
  }

  /** The lock of a pad as a device sees it. */
  of(key: string, device?: string): PadLock | null {
    const held = this.#standing(key);
    if (!held) return null;
    const { device: holder, name, until } = held;
    return {
      device: holder,
      name,
      mine: holder === device,
      until: new Date(until).toISOString(),
    };
  }

  /** Takes it or renews it. False: another device holds it, and `take` was not given. */
  take(key: string, device: string, name: string, take = false): boolean {
    const held = this.#standing(key);
    if (held && held.device !== device && !take) return false;
    clearTimeout(held?.timer);
    this.#held.set(key, {
      device,
      name,
      until: this.#now().getTime() + this.#ms,
      timer: this.#end(key, this.#ms),
    });
    if (held?.device !== device) this.#changed(key);
    return true;
  }

  /** Gives it up. Nothing happens when the device does not hold it. */
  release(key: string, device: string): void {
    if (this.#standing(key)?.device === device) this.#drop(key);
  }

  close(): void {
    for (const { timer } of this.#held.values()) clearTimeout(timer);
    this.#held.clear();
  }

  #standing(key: string): Held | undefined {
    const held = this.#held.get(key);
    if (held && held.until <= this.#now().getTime()) {
      this.#drop(key);
      return undefined;
    }
    return held;
  }

  #drop(key: string): void {
    clearTimeout(this.#held.get(key)?.timer);
    this.#held.delete(key);
    this.#changed(key);
  }

  /** Looks again when it should have ended, so that open pages are told without asking. */
  #end(key: string, ms: number): Held["timer"] {
    const timer = setTimeout(() => {
      const held = this.#standing(key);
      // A timer can be early by a little.
      if (held) held.timer = this.#end(key, Math.max(10, held.until - this.#now().getTime()));
    }, ms);
    timer.unref();
    return timer;
  }
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\b(?:OPR|OPiOS)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS|Chromium)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const PLATFORMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "Chromebook"],
  [/\bWindows\b/, "Windows"],
  [/\bMac(?:intosh| OS X)\b/, "Mac"],
  [/\bLinux\b/, "Linux"],
];

/** What a device is called, from what its browser says it is: “Chrome on Mac”. */
export function deviceName(agent = ""): string {
  const find = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(agent))?.[1];
  const browser = find(BROWSERS) ?? "A browser";
  const platform = find(PLATFORMS);
  return platform ? `${browser} on ${platform}` : browser;
}
