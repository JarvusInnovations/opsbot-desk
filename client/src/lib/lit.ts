import { createContext } from "react";

/** Where a row leads in a conversation: to a message, or to a card on it. */
export interface Place {
  message: string;
  card?: { id: string };
}

/** The card a row of the drawer led to, for as long as it is marked. */
export const LitContext = createContext<string | null>(null);

/** Leads to another card of the same chat and marks it, as a row of the drawer does. */
export const LeadContext = createContext<(place: Place) => void>(() => {});

/** How long the mark lasts: `--animate-lit` in index.css. */
export const LIT_MS = 2000;
