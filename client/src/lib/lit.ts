import { createContext } from "react";

/** The card a row of the drawer led to, for as long as it is marked. */
export const LitContext = createContext<string | null>(null);

/** How long the mark lasts: `--animate-lit` in index.css. */
export const LIT_MS = 2000;
