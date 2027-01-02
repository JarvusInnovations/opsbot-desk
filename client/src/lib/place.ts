import { type MouseEvent, type UIEvent, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";

/** How a view was left, by its place in the history: how far down, and at which row. */
const places = new Map<string, { top: number; row: string | null }>();

/**
 * Keeps how a view of rows is left, and puts it back so when the person comes back to it. Each row
 * that leads away has `data-row`. Where a row that had the focus goes, the heading gets it.
 */
export function useKeptPlace(isKnown: boolean, rows: number) {
  const { key } = useLocation();
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const isPut = useRef(false);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!isKnown || !box || isPut.current) {
      return;
    }
    isPut.current = true;
    const place = places.get(key);
    box.scrollTop = place?.top ?? 0;
    const row = place?.row && box.querySelector<HTMLElement>(`[data-row="${place.row}"]`);
    (row || heading.current)?.focus({ preventScroll: true });
  }, [key, isKnown]);

  // A row that had the focus can go by itself, and the focus is gone with it.
  const last = useRef(rows);
  useLayoutEffect(() => {
    if (rows < last.current && document.activeElement === document.body) {
      heading.current?.focus({ preventScroll: true });
    }
    last.current = rows;
  }, [rows]);

  const keep = (top: number, row: string | null = null) => places.set(key, { top, row });
  return {
    scroller,
    heading,
    onScroll: ({ currentTarget: { scrollTop } }: UIEvent<HTMLElement>) => {
      // A browser can tell of a scroll only after the press that came after it.
      const was = places.get(key);
      keep(scrollTop, was?.top === scrollTop ? was.row : null);
    },
    onClick: ({ target, currentTarget }: MouseEvent<HTMLElement>) => {
      const row = target instanceof Element && target.closest<HTMLElement>("[data-row]");
      if (row) {
        keep(currentTarget.scrollTop, row.dataset.row);
      }
    },
  };
}
