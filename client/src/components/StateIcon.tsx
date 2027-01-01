import type { ReactNode } from "react";
import type { State } from "@/lib/stage.ts";

const HAMMER = <path d="M3.5 16.5l7.1-7.1M10.2 2.8l7 7-3.1 3.1-7-7z" />;

/*
 * One small drawing for each state of a message, the bot and its workers, on the grid of Icon.tsx.
 * What goes on by itself loops, and what has been reached plays once and rests. Every drawing
 * is whole without its animation, which is how it stands with reduced motion.
 */
const DRAWINGS: Record<State, ReactNode> = {
  // A paper plane comes in and settles.
  sent: (
    <path className="motion-safe:animate-land" d="M17 3L2.8 8.2l5.8 3.2L12 17zM17 3l-8.4 8.4" />
  ),
  // One check, drawn in two strokes.
  delivered: (
    <>
      <path className="motion-safe:animate-draw origin-[4px_10.5px]" d="M4 10.5l4 4" />
      <path
        className="motion-safe:animate-draw origin-[8px_14.5px] [animation-delay:0.15s]"
        d="M8 14.5l8-9"
      />
    </>
  ),
  // An hourglass runs out and is turned over.
  waiting: (
    <g className="motion-safe:animate-turn-over origin-[10px_10px]">
      <path d="M5 2.5h10M5 17.5h10M6.2 2.5v2.7c0 2.2 2.6 3 2.6 4.8s-2.6 2.6-2.6 4.8v2.7M13.8 2.5v2.7c0 2.2-2.6 3-2.6 4.8s2.6 2.6 2.6 4.8v2.7" />
      <path className="motion-safe:animate-sand" d="M9.6 5.6h.8" strokeWidth="2.4" />
    </g>
  ),
  // The sun comes up. The inner svg is the horizon that hides it.
  waking: (
    <>
      <svg width="20" height="14.6" viewBox="0 0 20 14.6">
        <circle className="motion-safe:animate-rise" cx="10" cy="14" r="4" />
      </svg>
      <path className="motion-safe:animate-glow" d="M10 6.2V3.7M4.6 8.6L2.9 6.9M15.4 8.6l1.7-1.7" />
      <path d="M2 16h16" />
    </>
  ),
  // An eye goes along the lines.
  reading: (
    <>
      <path d="M1.8 10S4.8 4.8 10 4.8 18.2 10 18.2 10 15.2 15.2 10 15.2 1.8 10 1.8 10z" />
      <circle
        className="motion-safe:animate-scan"
        cx="10"
        cy="10"
        r="2.1"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  // A second check joins the first.
  read: (
    <>
      <path d="M1.5 10.5l4 4 8-9" />
      <path className="motion-safe:animate-draw origin-[10.5px_14.5px]" d="M10.5 14.5l8-9" />
    </>
  ),
  // A cup, put down. Its steam rises once.
  idle: (
    <>
      <path d="M3.5 8.5h10.5v4.2a4 4 0 0 1-4 4H7.5a4 4 0 0 1-4-4zM14 9.8h.9a2 2 0 0 1 0 4H14" />
      <path className="motion-safe:animate-steam" d="M7 5.8V3.4" />
      <path className="motion-safe:animate-steam [animation-delay:0.25s]" d="M10.6 5.8V3.4" />
    </>
  ),
  // A gear turns.
  working: (
    <g className="motion-safe:animate-gear origin-[10px_10px]">
      <circle cx="10" cy="10" r="5" />
      <circle cx="10" cy="10" r="1.3" />
      <path
        strokeWidth="2.6"
        strokeLinecap="butt"
        d="M10 5V1.8M10 15v3.2M14.33 7.5l2.77-1.6M5.67 12.5L2.9 14.1M14.33 12.5l2.77 1.6M5.67 7.5L2.9 5.9"
      />
    </g>
  ),
  // Two z's drift up, a few times, and stay.
  asleep: (
    <>
      <path className="motion-safe:animate-doze" d="M3 9.5h6.5L3 17h6.5" />
      <path className="motion-safe:animate-doze [animation-delay:0.5s]" d="M12 3h5l-5 5.8h5" />
    </>
  ),
  // A hammer taps.
  running: <g className="motion-safe:animate-tap origin-[3.5px_16.5px]">{HAMMER}</g>,
  // The same, put down.
  quiet: <g className="opacity-60">{HAMMER}</g>,
  // A flag is put up.
  finished: (
    <>
      <path d="M5 17.5v-15" />
      <path
        className="motion-safe:animate-draw origin-[5px_7px]"
        d="M5 3.5h10.5l-2.6 3.7 2.6 3.7H5"
      />
    </>
  ),
  // A cross in a circle.
  failed: (
    <>
      <circle cx="10" cy="10" r="7.3" />
      <path
        className="motion-safe:animate-draw origin-[10px_10px]"
        d="M7.3 7.3l5.4 5.4M12.7 7.3l-5.4 5.4"
      />
    </>
  ),
  // A square in a circle.
  stopped: (
    <>
      <circle cx="10" cy="10" r="7.3" />
      <path d="M7.7 7.7h4.6v4.6H7.7z" />
    </>
  ),
  // A signal fades behind its stroke.
  silent: (
    <>
      <path
        className="motion-safe:animate-fade opacity-45"
        d="M2.5 8.2a10.6 10.6 0 0 1 15 0M5.8 11.7a6 6 0 0 1 8.4 0M10 15.4v.1"
      />
      <path d="M3.5 3l13 14" />
    </>
  ),
};

/** It is hidden from a screen reader, so what it stands in or beside says the state in words. */
export function StateIcon({ state }: { state: State }) {
  return (
    <svg
      // Another state is another drawing, so its animation starts at the beginning.
      key={state}
      data-state={state}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="block size-4 shrink-0"
    >
      {DRAWINGS[state]}
    </svg>
  );
}
