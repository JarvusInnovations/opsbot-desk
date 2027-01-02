/*
 * The chats the person was in on this device, the last one first. Only their ids are kept: what a
 * chat is called is asked of the server each time.
 */

const KEPT = "desk.visited";
const MOST = 50;

/** For a browser that refuses to keep anything. Then they are known until the page is left. */
let here: string[] = [];

export function readVisits(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : [];
  } catch {
    return here;
  }
}

export function noteVisit(id: string): void {
  // Read again each time, because another tab can have added to it.
  here = [id, ...readVisits().filter((other) => other !== id)].slice(0, MOST);
  try {
    localStorage.setItem(KEPT, JSON.stringify(here));
  } catch {
    // See `here`.
  }
}
