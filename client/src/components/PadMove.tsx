import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Target, gapsOf, placeOfTarget, stepTarget, targetNear } from "@/lib/arrange.ts";
import type { Line } from "@/lib/outline.ts";
import type { OpenPad } from "@/lib/pads.ts";
import { Icon } from "./Icon.tsx";

/** How far a finger goes sideways for one level. A level is narrower on a phone than a hand is steady. */
const LEAST_LEVEL = 24;
/** So near the edge of what scrolls, the outline goes on under the finger. */
const EDGE = 56;
const MOST_SCROLL = 12;

const scrollerOf = (from: HTMLElement): HTMLElement | null => {
  let at = from.parentElement;
  while (at && !/auto|scroll/u.test(getComputedStyle(at).overflowY)) {
    at = at.parentElement;
  }
  return at;
};

/** How high the place below a line is, in the box around the list. */
const heightIn = (list: HTMLElement, after: number | null): number => {
  const row =
    after === null
      ? null
      : list.querySelector<HTMLElement>(`[data-row="${CSS.escape(`${after}`)}"]`);
  return row ? row.offsetTop + row.offsetHeight : list.offsetTop;
};

interface Drag {
  pointer: number;
  /** From the line to where it was taken. */
  grip: number;
  x: number;
  depth: number;
  /** Where the finger is now. */
  at: { x: number; y: number };
  frame: number;
}

/**
 * The line that says where the selected lines go. It lies over the list, so that it stays the same
 * element while it is dragged from one place to another.
 */
export function DropLine({
  pad,
  lines,
  ids,
  aimed,
  list,
}: {
  pad: OpenPad;
  lines: Line[];
  ids: readonly number[];
  aimed: Target;
  list: RefObject<HTMLUListElement | null>;
}) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const { to, at, last, words } = placeOfTarget(lines, ids, aimed);
  const { after } = to;

  useLayoutEffect(() => {
    const box = list.current;
    if (!box) {
      return undefined;
    }
    const measure = () => setTop(heightIn(box, after));
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [after, list]);

  const isThere = top !== null;
  useLayoutEffect(() => {
    if (isThere) {
      handle.current?.focus({ preventScroll: true });
    }
  }, [isThere]);
  // With the keyboard it stays in view. A finger scrolls by itself.
  useLayoutEffect(() => {
    if (top !== null && !drag.current) {
      handle.current?.scrollIntoView({ block: "nearest" });
    }
  }, [top]);
  useEffect(
    () => () => {
      cancelAnimationFrame(drag.current?.frame ?? 0);
      drag.current = null;
    },
    [],
  );

  const follow = () => {
    const now = drag.current;
    const box = list.current;
    const around = box?.parentElement;
    if (!now || !box || !around) {
      return;
    }
    const style = getComputedStyle(around);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const level = Number.parseFloat(style.getPropertyValue("--level")) * rem;
    const by = Math.round((now.at.x - now.x) / Math.max(LEAST_LEVEL, level));
    const height = now.at.y - now.grip - around.getBoundingClientRect().top;
    const { outline, choice } = pad.state();
    pad.aim(
      targetNear(
        gapsOf(outline.lines, choice?.ids ?? []),
        (id) => heightIn(box, id),
        height,
        now.depth + by,
      ),
    );
  };

  /** While the finger is at an edge, what is beyond it comes into view. */
  const creep = () => {
    const now = drag.current;
    const around = handle.current && scrollerOf(handle.current);
    if (!now || !around) {
      return;
    }
    const { top: from, bottom: till } = around.getBoundingClientRect();
    const past = Math.min(0, now.at.y - from - EDGE) + Math.max(0, now.at.y - till + EDGE);
    if (past) {
      around.scrollBy(0, Math.max(-MOST_SCROLL, Math.min(MOST_SCROLL, past / 4)));
      follow();
    }
    now.frame = requestAnimationFrame(creep);
  };

  const letGo = ({ pointerId }: PointerEvent) => {
    if (drag.current?.pointer === pointerId) {
      cancelAnimationFrame(drag.current.frame);
      drag.current = null;
      // Let go at an edge, half of it may be beyond that.
      handle.current?.scrollIntoView({ block: "nearest" });
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = {
      ArrowUp: { down: -1 },
      ArrowDown: { down: 1 },
      ArrowLeft: { deeper: -1 },
      ArrowRight: { deeper: 1 },
      Home: { down: -last },
      End: { down: last },
    }[event.key];
    const does = step
      ? () => pad.aim(stepTarget(lines, ids, to, step))
      : event.key === "Enter"
        ? () => pad.endMove(true)
        : event.key === "Escape"
          ? () => pad.endMove(false)
          : null;
    if (does && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      does();
    }
  };

  return (
    <div
      ref={handle}
      role="slider"
      tabIndex={0}
      aria-label="Where the selected lines go"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={words}
      aria-describedby="pad-move-hint"
      data-drop={to.depth}
      className="group absolute inset-x-2 z-10 outline-none h-11 -translate-y-1/2 cursor-grab touch-none scroll-my-4 rounded-full select-none active:cursor-grabbing"
      style={{ top: top ?? 0, visibility: isThere ? undefined : "hidden" }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) {
          return;
        }
        const box = event.currentTarget.getBoundingClientRect();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointer: event.pointerId,
          grip: event.clientY - (box.top + box.height / 2),
          x: event.clientX,
          depth: to.depth,
          at: { x: event.clientX, y: event.clientY },
          frame: requestAnimationFrame(creep),
        };
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointer === event.pointerId) {
          drag.current.at = { x: event.clientX, y: event.clientY };
          follow();
        }
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 flex items-center"
        style={{ paddingLeft: `min(calc(var(--level) * ${to.depth}), 45%)` }}
      >
        <span className="border-ink bg-page ml-2 size-3 shrink-0 rounded-full border-3" />
        <span className="bg-ink h-[3px] min-w-0 flex-1" />
        <span className="bg-ink text-page outline-ink group-focus-visible:outline-3 outline-offset-2 grid size-8 shrink-0 place-items-center rounded-full">
          <Icon name="move" size={18} />
        </span>
      </span>
      <span id="pad-move-hint" className="sr-only">
        Up and Down go from place to place, Left and Right change the level. Enter moves the lines
        there. Escape goes back.
      </span>
    </div>
  );
}
