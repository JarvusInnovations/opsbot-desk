import type { Reference } from "@opsbot-desk/server/api";
import {
  type DOMAttributes,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { type DetailsAs, DetailsPanel } from "@/components/ReferenceDetails.tsx";

/* When the details of a pull request or an issue open and close, by mouse, keyboard and finger. */

/** How long the mouse or the focus rests on a mention before they open, and how long it may be away. */
const OPEN_MS = 400;
const AWAY_MS = 250;
/** How long a finger stays down, and how far it may move meanwhile. */
const HOLD_MS = 450;
const MOVED = 10;

type Handlers = Partial<DOMAttributes<HTMLElement>>;

/** The one that is open. There is never a second. */
let open: { id: string; close: () => void } | null = null;

/**
 * The details of an item that is known, for a mention of it. `hover` goes on what the mouse has to be
 * at, `press` on its link, and `panel` right after the link, so that Tab goes from the link into it and
 * on. `open` is for a control of its own. Without a known item none of them does anything.
 */
export function useDetails(
  reference: Reference | undefined,
  anchor: RefObject<HTMLElement | null>,
): {
  isOpen: boolean;
  hover: Handlers;
  press: Handlers;
  panel: ReactNode;
  open: (from: HTMLElement) => void;
} {
  const [as, setAs] = useState<DetailsAs | null>(null);
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const box = useRef<HTMLDivElement>(null);
  /** Where the focus goes back to, if it was in it. */
  const from = useRef<HTMLElement | null>(null);
  const isGivenBack = useRef(false);
  const finger = useRef({ x: 0, y: 0, isDown: false, held: false });

  const me = useId();
  const close = useCallback(() => {
    clearTimeout(timer.current);
    if (box.current?.contains(document.activeElement)) {
      // That it has the focus again is no wish to see it again.
      isGivenBack.current = true;
      from.current?.focus({ preventScroll: true });
      isGivenBack.current = false;
    }
    if (open?.id === me) {
      open = null;
    }
    setAs(null);
  }, [me]);
  const show = (how: DetailsAs, element: HTMLElement) => {
    clearTimeout(timer.current);
    if (open?.id !== me) {
      open?.close();
    }
    open = { id: me, close };
    from.current = element;
    setAs(how);
  };
  const soon = (ms: number, what: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(what, ms);
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (open?.id === me) {
        open = null;
      }
    },
    [me],
  );

  if (!reference) {
    return { isOpen: false, hover: {}, press: {}, panel: null, open: () => {} };
  }
  const isIn = (target: EventTarget | null) =>
    target instanceof Node && box.current?.contains(target) === true;
  const stay = () => clearTimeout(timer.current);
  const away = () => {
    if (as === "beside") {
      soon(AWAY_MS, close);
    } else if (!as) {
      stay();
    }
  };
  const left = ({ relatedTarget: to }: FocusEvent) => {
    if (as !== "sheet" && !isIn(to) && to !== from.current) {
      close();
    }
  };
  const hover = {
    onPointerEnter: ({ pointerType, currentTarget }: PointerEvent<HTMLElement>) => {
      if (pointerType === "mouse") {
        stay();
        if (!as) {
          // On a card its link is what can have the focus.
          const link = currentTarget.querySelector<HTMLElement>("a") ?? currentTarget;
          soon(OPEN_MS, () => show("beside", link));
        }
      }
    },
    onPointerLeave: ({ pointerType }: PointerEvent) => {
      if (pointerType === "mouse") {
        away();
      }
    },
    // Whoever presses something there has read enough.
    onPointerDown: ({ pointerType, target }: PointerEvent) => {
      if (pointerType === "mouse" && !isIn(target)) {
        close();
      }
    },
  };
  const press = {
    onPointerDown: ({
      pointerType,
      clientX,
      clientY,
      currentTarget,
    }: PointerEvent<HTMLElement>) => {
      const isDown = pointerType !== "mouse";
      finger.current = { x: clientX, y: clientY, isDown, held: false };
      if (isDown) {
        soon(HOLD_MS, () => {
          finger.current.held = true;
          show("sheet", currentTarget);
        });
      }
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent) => {
      const { x, y, isDown, held } = finger.current;
      if (isDown && !held && Math.hypot(clientX - x, clientY - y) > MOVED) {
        finger.current.isDown = false;
        stay();
      }
    },
    onPointerUp: () => {
      if (finger.current.isDown) {
        finger.current.isDown = false;
        stay();
      }
    },
    onPointerCancel: () => {
      if (finger.current.isDown && !finger.current.held) {
        finger.current.isDown = false;
        stay();
      }
    },
    // The browser's own menu for a link that a finger holds.
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      const { isDown, held } = finger.current;
      if (isDown || held) {
        event.preventDefault();
        if (!held) {
          finger.current.held = true;
          show("sheet", event.currentTarget);
        }
      }
    },
    onClick: (event: MouseEvent) => {
      if (finger.current.held) {
        finger.current.held = false;
        event.preventDefault();
      }
    },
    onFocus: ({ currentTarget }: FocusEvent<HTMLElement>) => {
      if (!as && !isGivenBack.current && currentTarget.matches(":focus-visible")) {
        soon(OPEN_MS, () => show("beside", currentTarget));
      }
    },
    onBlur: (event: FocusEvent) => {
      stay();
      left(event);
    },
  };
  return {
    isOpen: as !== null,
    hover,
    press,
    open: (element) => show("sheet", element),
    // A place of its own in the page, because a mention can stand in the middle of a sentence.
    panel: as && (
      <span ref={setHost} className="contents">
        {host &&
          createPortal(
            <DetailsPanel
              key={as}
              reference={reference}
              as={as}
              anchor={anchor}
              box={box}
              onClose={close}
              onStay={stay}
              onAway={away}
              onLeft={left}
            />,
            host,
          )}
      </span>
    ),
  };
}
