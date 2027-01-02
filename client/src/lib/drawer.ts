import { useCallback, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { OPENED_HERE, wasOpenedHere } from "./opened.ts";

/*
 * Whether the drawer of open items is open, and as what. Beside the conversation it is a setting of
 * this device. Over it, it is in the address, so the phone's Back button closes it: `?drawer`.
 */

const PARAM = "drawer";
const KEPT = "desk.drawer";

/** Where the drawer fits beside the conversation: `xl` in index.css. */
const wide = window.matchMedia("(min-width: 80rem)");
const onWide = (changed: () => void) => {
  wide.addEventListener("change", changed);
  return () => wide.removeEventListener("change", changed);
};

/** A browser can refuse to keep anything. Then it is open until the page is left. */
function readKept(): boolean {
  try {
    return localStorage.getItem(KEPT) !== null;
  } catch {
    return false;
  }
}
function writeKept(kept: boolean): void {
  try {
    if (kept) {
      localStorage.setItem(KEPT, "open");
    } else {
      localStorage.removeItem(KEPT);
    }
  } catch {
    // See readKept.
  }
}

export interface Drawer {
  isOpen: boolean;
  /** `panel`: beside the conversation. `sheet`: over it. */
  as: "panel" | "sheet";
  open: () => void;
  close: () => void;
}

export function useDrawer(): Drawer {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation() as { state: unknown };
  const navigate = useNavigate();
  const isWide = useSyncExternalStore(onWide, () => wide.matches);
  const [isKept, setIsKept] = useState(readKept);
  const isAsked = params.has(PARAM);

  const keep = useCallback((kept: boolean) => {
    writeKept(kept);
    setIsKept(kept);
  }, []);
  const open = useCallback(() => {
    if (isWide) {
      keep(true);
      return;
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set(PARAM, "open");
        return next;
      },
      { state: OPENED_HERE },
    );
  }, [isWide, keep, setParams]);
  const close = useCallback(() => {
    if (isWide) {
      keep(false);
    }
    if (!isAsked) {
      return;
    }
    // Back to where the tap was, as the viewer does, so Back does not open it again.
    if (wasOpenedHere(state)) {
      void navigate(-1);
      return;
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(PARAM);
        return next;
      },
      { replace: true },
    );
  }, [isWide, isAsked, keep, navigate, setParams, state]);

  return {
    isOpen: isAsked || (isWide && isKept),
    as: isWide ? "panel" : "sheet",
    open,
    close,
  };
}
