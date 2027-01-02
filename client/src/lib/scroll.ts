/** Puts something at the top of the box that scrolls it, so far below its edge. Only that box moves. */
export function topIn(box: HTMLElement, element: HTMLElement, below: number): void {
  box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top - below;
}

/**
 * Puts something in the middle of the box that scrolls it, or its beginning at the top when it is
 * higher than the box. Only that box moves. `scrollIntoView` would move everything around it as well,
 * the window included.
 */
export function centerIn(box: HTMLElement | null, element: HTMLElement | null): void {
  if (!box || !element) {
    return;
  }
  const { top, height } = element.getBoundingClientRect();
  const above = Math.max(0, (box.clientHeight - height) / 2);
  box.scrollTop += top - box.getBoundingClientRect().top - above;
}

/** How close to its end a conversation still counts as being there. */
export const NEAR = 80;

/** Where a box that scrolls is, and the furthest it can go. */
export interface Resting {
  top: number;
  end: number;
}

export const restingOf = ({ scrollTop, scrollHeight, clientHeight }: HTMLElement): Resting => ({
  top: scrollTop,
  end: scrollHeight - clientHeight,
});

/**
 * Whether a box that was at its end was scrolled up since. It is measured from the end as it was, so
 * that something new below is no scroll. A box whose content got shorter is moved up by the browser,
 * and is at its end.
 */
export const hasLeftEnd = (last: Resting | null, now: Resting): boolean =>
  last !== null && now.top < last.top && last.end - now.top >= NEAR && now.end - now.top >= NEAR;
