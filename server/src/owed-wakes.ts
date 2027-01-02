import type { Store } from "./store/store.ts";
import type { Woken } from "./store/owed.ts";

/** By the clock and not by a timer for each, so a host that slept or a clock that was set is no matter. */
const LOOK_EVERY_MS = 1000;

/**
 * Wakes what the bot owes when its time comes. The store records that it woke before anyone is told, so
 * it wakes once. What came due while the server was down wakes at its start.
 */
export class OwedWakes {
  readonly #options: { store: Store; tell: (woken: Woken) => void; onError: (e: unknown) => void };
  readonly #looking: ReturnType<typeof setInterval>;
  #failed = "";

  constructor(options: {
    store: Store;
    tell: (woken: Woken) => void;
    onError: (error: unknown) => void;
  }) {
    this.#options = options;
    this.look();
    this.#looking = setInterval(() => this.look(), LOOK_EVERY_MS);
    this.#looking.unref();
  }

  look(): void {
    const { store, tell, onError } = this.#options;
    try {
      for (const woken of store.wakeOwed()) tell(woken);
      this.#failed = "";
    } catch (error) {
      // Once, and not at each look for as long as it lasts.
      if (String(error) !== this.#failed) onError(error);
      this.#failed = String(error);
    }
  }

  close(): void {
    clearInterval(this.#looking);
  }
}
