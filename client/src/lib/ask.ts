import type { Ask } from "@opsbot-desk/server/api";

/** What was chosen and said, in one line: “2. The second” and your own words. */
export function answerWords(
  { options }: Pick<Ask, "options">,
  { chosen, words }: { chosen: number[]; words?: string | null | undefined },
): string {
  const named = chosen.flatMap((number) => {
    const option = options[number - 1];
    return option ? [`${number}. ${option.label}`] : [];
  });
  if (named.length === 0) {
    return words ? "your own words" : "none of these";
  }
  return `${named.join("; ")}${words ? ", and your own words" : ""}`;
}
