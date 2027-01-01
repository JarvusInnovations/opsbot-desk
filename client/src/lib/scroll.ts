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
