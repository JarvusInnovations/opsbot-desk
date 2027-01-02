import type { ThreadList } from "@opsbot-desk/server/api";

/*
 * What this device still shows for a thread is taken away once the person has read it. The page
 * knows what is read. The worker (client/public/sw.js) closes what is about that, and not the page,
 * because Chrome can lose a notification when a page asks for them while another is being shown.
 * The worker does one thing after the other.
 */

/** What has been read: all that landed up to a place in the log, in these threads. */
export interface Read {
  up_to: number;
  /** In one thread, or in every thread but these. */
  threads: { only: string } | { except: string[] };
}

/** By the server's list. It knows nothing of what landed after it was made. */
export const readByList = ({ unread_threads, as_of }: ThreadList): Read => ({
  up_to: as_of,
  threads: { except: unread_threads },
});

/** By what is on screen: one thread, as far as it is loaded. */
export const readOnScreen = (thread: string, landed: number): Read => ({
  up_to: landed,
  threads: { only: thread },
});

/** Has the worker close every notification about what has been read. */
export async function closeRead(read: Read): Promise<void> {
  // Without a worker nothing was shown. Should this fail, they stay until the person clears them.
  const worker = await navigator.serviceWorker?.getRegistration().catch(() => null);
  worker?.active?.postMessage({ read });
}
