import { useEffect, useState, useSyncExternalStore } from "react";
import { useDesk } from "./desk-context.ts";
import { OpenPad } from "./pads.ts";

/**
 * A pad for as long as something shows it. It follows the feed, saves when the page is hidden or shows
 * something else, and looks again when it is back. For another key the component needs another `key`.
 */
export function useOpenPad(key: string) {
  const desk = useDesk();
  const [pad] = useState(() => new OpenPad(key));
  const state = useSyncExternalStore(pad.subscribe, pad.state, pad.state);
  useEffect(() => {
    void pad.load();
    const stop = desk.followPads((notice) => {
      if (notice.type === "all" || notice.key === key) {
        void pad.load();
      }
    });
    const onVisibility = () =>
      void (document.visibilityState === "hidden" ? pad.leave() : pad.load());
    const onHide = () => void pad.leave();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      void pad.leave();
    };
  }, [desk, pad, key]);
  return { pad, state };
}
