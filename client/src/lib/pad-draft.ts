/*
 * What this device keeps of pads: text that was typed and is not saved, and the name this tab goes by.
 */

/** Text that is in no pad. The person can copy it from beside the pad it was typed in. */
export interface Kept {
  id: string;
  body: string;
  /** The version of the pad it was based on. */
  base: string | null;
  /** `unsaved`: the page was closed before it could be saved. */
  why: "discarded" | "lost" | "unsaved";
  at: string;
}

/** What is typed in a tab right now and not saved yet. */
export interface PadDraft {
  body: string;
  base: string | null;
  device: string;
  at: string;
}

interface Stored {
  kept: Kept[];
  draft: PadDraft | null;
}

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const nameOf = (key: string) => `desk.pad.${key}`;

/** The store of the device. Without one, text is kept as long as the page is open. */
function ownStorage(): DraftStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

export class PadDrafts {
  readonly #storage: DraftStorage | null;

  constructor(storage: DraftStorage | null = ownStorage()) {
    this.#storage = storage;
  }

  read(key: string): Stored {
    try {
      const { kept = [], draft = null } = JSON.parse(
        this.#storage?.getItem(nameOf(key)) ?? "{}",
      ) as Partial<Stored>;
      return { kept, draft };
    } catch {
      return { kept: [], draft: null };
    }
  }

  change(key: string, change: Partial<Stored>): void {
    const next = { ...this.read(key), ...change };
    try {
      if (next.draft || next.kept.length > 0) {
        this.#storage?.setItem(nameOf(key), JSON.stringify(next));
      } else {
        this.#storage?.removeItem(nameOf(key));
      }
    } catch {
      // It is full or not allowed. The page still has the text.
    }
  }
}

const TAB = "desk.tab";

/**
 * Takes a name for as long as the page lives. False: another tab has it, which happens when a tab is
 * copied, because the browser copies what it keeps as well.
 */
function claim(name: string): Promise<boolean> {
  if (!navigator.locks) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    navigator.locks
      .request(`${TAB}.${name}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock && new Promise(() => {});
      })
      .catch(() => resolve(true));
  });
}

async function nameTab(): Promise<string> {
  let known: string | null = null;
  try {
    known = sessionStorage.getItem(TAB);
  } catch {
    // Then the name lasts until the page is loaded again.
  }
  if (known && (await claim(known))) {
    return known;
  }
  const name = crypto.randomUUID();
  await claim(name);
  try {
    sessionStorage.setItem(TAB, name);
  } catch {
    // As above.
  }
  return name;
}

let tab: Promise<string> | null = null;

/** What this tab is called, to the server and to the tabs beside it. */
export function tabName(): Promise<string> {
  tab ??= nameTab();
  return tab;
}
