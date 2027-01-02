import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge has to be told the design's own type sizes, or it takes them for colors. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: { "font-size": [{ text: ["label", "hint", "body", "lead", "heading", "title"] }] },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
