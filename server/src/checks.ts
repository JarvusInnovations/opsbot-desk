import type { CheckKind, CheckResult } from "./api.ts";
import type { Store } from "./store/store.ts";

/**
 * The latest result of each check. They are kept in the store. One the store would not take is
 * kept here until the next that it does, so the page can show it for as long as the server runs.
 */
export class Checks {
  readonly #store: Store;
  readonly #unrecorded = new Map<CheckKind, CheckResult>();

  constructor(store: Store) {
    this.#store = store;
  }

  /** Never throws. A result that cannot be recorded is a failure, whatever it was. */
  record(kind: CheckKind, ok: boolean, detail: string): CheckResult {
    try {
      const result = this.#store.recordCheck(kind, ok, detail);
      this.#unrecorded.delete(kind);
      return result;
    } catch (error) {
      const at = new Date().toISOString();
      const why = `${detail} The result could not be recorded: ${(error as Error).message}.`;
      const result = { kind, ok: false, at, detail: why, recorded: false };
      this.#unrecorded.set(kind, result);
      return result;
    }
  }

  /** Never throws. A store that cannot say how its checks went counts as a failed check. */
  latest(): CheckResult[] {
    const latest = new Map<CheckKind, CheckResult>();
    try {
      for (const result of this.#store.checks()) latest.set(result.kind, result);
    } catch (error) {
      latest.set("integrity", {
        kind: "integrity",
        ok: false,
        at: new Date().toISOString(),
        detail: `The results of earlier checks cannot be read: ${(error as Error).message}.`,
        recorded: false,
      });
    }
    for (const result of this.#unrecorded.values()) latest.set(result.kind, result);
    return [...latest.values()];
  }
}
