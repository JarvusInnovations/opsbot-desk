// @ts-expect-error: the skill's scripts come without types.
import { KNOWN_SECRETS } from "../../skills/opsbot-desk/scripts/secrets.mjs";

/** The list the hook for the bot's harness masks by, so there is one. The page uses this file too. */
export const KNOWN: RegExp = KNOWN_SECRETS;

/**
 * Whether there is a token or a key in what the person wrote, by its known beginning. A file can be
 * named after what is in it, such as `~/.config/npm_token`, so in a path it has to look made as well.
 */
export const looksSecret = (text: string): boolean =>
  [...text.matchAll(KNOWN)].some(({ 0: found, index }) => {
    if (!/[/\\]/.test(text[index - 1] ?? "")) return true;
    const [name = ""] = found.split("/");
    return name.length >= 20 && /\d/.test(name);
  });
