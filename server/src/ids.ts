import { randomBytes } from "node:crypto";

/** Hex, so an id is always safe as a path, a URL part and a command argument. */
export const newId = () => randomBytes(10).toString("hex");

export const ID = /^[0-9a-f]{20}$/;
