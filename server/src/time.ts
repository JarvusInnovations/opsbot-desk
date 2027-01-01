import { StoreError } from "./store/errors.ts";

/**
 * A time from a request, in the one form that is stored. The schema lets some through that no clock
 * here can hold, such as a leap second.
 */
export function timeFrom(given: string): string {
  const at = Date.parse(given);
  if (Number.isNaN(at))
    throw new StoreError("invalid", `“${given}” is not a time the Desk can use.`);
  return new Date(at).toISOString();
}
