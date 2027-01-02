import { useEffect, useState } from "react";

/** What came of copying: where the browser does not let the page copy, the text is selected. */
export type Copied = "copied" | "selected" | null;

export const NOT_COPIED = "It could not be copied. It is selected, so you can copy it.";

/** Copies a text, and says for a few seconds what came of it. `shown` is the element it stands in. */
export function useCopy(
  text: string,
  shown: { readonly current: HTMLElement | null },
): [Copied, () => Promise<void>] {
  // A number with it, so that a second copy is said for as long as the first.
  const [came, setCame] = useState<{ what: Copied; n: number }>({ what: null, n: 0 });
  useEffect(() => {
    if (!came.what) {
      return undefined;
    }
    const timer = setTimeout(() => setCame({ what: null, n: 0 }), 4000);
    return () => clearTimeout(timer);
  }, [came]);
  const copy = async () => {
    let what: Copied = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (shown.current) {
        getSelection()?.selectAllChildren(shown.current);
      }
      what = "selected";
    }
    setCame(({ n }) => ({ what, n: n + 1 }));
  };
  return [came.what, copy];
}
