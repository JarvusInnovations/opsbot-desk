import { describe, expect, test } from "bun:test";
import type { Message, Reference } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { answerWords } from "@/lib/ask.ts";
import { isOlder } from "@/lib/desk.ts";
import { ReferencesContext, standing, withReferences } from "@/lib/references.ts";
import { DocumentText, MessageText } from "./Markdown.tsx";
import { ReferenceCard } from "./Reference.tsx";

/* How a pull request or an issue is drawn in a message and on its card. */

const PR = "https://github.com/example/trail/pull/12";

const reference = (change: Partial<Reference> = {}): Reference => ({
  id: "r",
  repo: "example/trail",
  number: 12,
  type: "pr",
  tag: "TRAIL",
  state: "open",
  title: "Night colors",
  checks: "passing",
  review: "approved",
  opened_at: null,
  rev: 2,
  ...change,
});

const chat = (text: string, ...known: Reference[]) =>
  renderToStaticMarkup(
    <ReferencesContext value={withReferences({}, known)}>
      <MessageText text={text} />
    </ReferencesContext>,
  );
/** The words alone, as they are seen. */
const seen = (html: string) =>
  html
    .replaceAll(/<span class="sr-only">[^<]*<\/span>/gu, "")
    .replaceAll(/<[^>]+>/gu, "")
    .replaceAll("\u00A0", " ");

describe("an address in a message", () => {
  test("is short, leads where it was written to lead, and says how the item stands", () => {
    const html = chat(`See ${PR}#issuecomment-9.`, reference());
    expect(seen(html)).toBe("See TRAIL PR#12.");
    expect(html).toContain(`href="${PR}#issuecomment-9"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain("Pull request, Open, Checks passing, Approved: ");
    expect(html).toContain('data-reference="pr open" data-checks="passing"');
  });

  test("goes by the repository's name without a tag, and by what GitHub says it is", () => {
    expect(seen(chat(PR, reference({ tag: null })))).toBe("example/trail PR#12");
    expect(seen(chat(PR.replace("pull", "issues"), reference()))).toBe("TRAIL PR#12");
    expect(seen(chat(PR.replace("pull", "issues")))).toBe("example/trail#12");
  });

  test("the words of a link stay, and get the drawing", () => {
    const html = chat(`[the **new** colors](${PR})`, reference({ state: "merged", checks: null }));
    expect(seen(html)).toBe("the new colors");
    expect(html).toContain('data-reference="pr merged"');
    // Also when the words are an address.
    expect(seen(chat(`[${PR}](${PR})`, reference()))).toBe(PR);
  });

  test("is left alone in code, in a file, and when it names no item", () => {
    for (const text of [`\`${PR}\``, `\`\`\`\n${PR}\n\`\`\``, "https://github.com/example/trail"]) {
      const html = chat(text, reference());
      expect(html).not.toContain("data-reference");
      expect(seen(html)).toContain("https://github.com/example/trail");
    }
    expect(renderToStaticMarkup(<DocumentText text={PR} />)).not.toContain("data-reference");
  });

  test("that the Desk does not follow says that its state is not known", () => {
    expect(chat(PR)).toContain("Pull request, State not known: ");
  });
});

describe("how an item stands", () => {
  test("is a shape and words of its own for each state", () => {
    const states = [
      ["pr", "open"],
      ["pr", "draft"],
      ["pr", "merged"],
      ["pr", "closed"],
      ["issue", "open"],
      ["issue", "done"],
      ["issue", "not_planned"],
      ["pr", "unknown"],
    ] as const;
    const drawings = states.map(([type, state]) => {
      const html = chat(PR, reference({ type, state, checks: null, review: null }));
      return /<svg[^>]*>(?<shape>.*?)<\/svg>/u.exec(html)?.groups?.shape;
    });
    expect(new Set(drawings).size).toBe(states.length);
    const words = states.map(([type, state]) =>
      [type, ...standing({ state, checks: null, review: null })].join(" "),
    );
    expect(new Set(words).size).toBe(states.length);
  });

  test("the checks are a shape as well", () => {
    const marks = (["passing", "failing", "pending"] as const).map(
      (checks) => chat(PR, reference({ checks })).split("<svg")[2],
    );
    expect(new Set(marks).size).toBe(3);
  });
});

const card = (posted: Reference, known: Reference[] = [], line?: string) =>
  renderToStaticMarkup(
    <ReferencesContext value={withReferences({}, known)}>
      <ReferenceCard
        reference={posted}
        said={line === undefined ? undefined : { title: "As the bot called it", line }}
      />
    </ReferencesContext>,
  );

describe("a card", () => {
  test("shows the title, the name and how it stands, as the page knows it now", () => {
    expect(seen(card(reference()))).toBe(
      "Night colorsTRAIL PR#12 · Open · Checks passing · Approved",
    );
    const merged = reference({ state: "merged", checks: null, review: null, rev: 3 });
    expect(seen(card(reference(), [merged]))).toBe("Night colorsTRAIL PR#12 · Merged");
    expect(seen(card(merged, [reference()]))).toContain("Merged");
    expect(card(reference())).toContain(`href="${PR}"`);
  });

  test("shows the bot's words only while nothing better is known", () => {
    const unknown = reference({ state: "unknown", title: null, checks: null, review: null });
    expect(seen(card(unknown))).toBe("TRAIL PR#12State not known");
    expect(seen(card(unknown, [], "Ready"))).toBe(
      "As the bot called itTRAIL PR#12 · State not known · Ready",
    );
    expect(seen(card(reference(), [], "Ready"))).not.toContain("Ready");
  });
});

test("an older copy of a reference never takes the place of a newer one", () => {
  const known = withReferences({}, [reference({ rev: 3, state: "merged" })]);
  expect(withReferences(known, [reference({ rev: 2 })])).toBe(known);
  expect(Object.values(withReferences(known, [reference({ rev: 4 })]))).toMatchObject([{ rev: 4 }]);
});

/** A message with an ask, answered or not. */
const message = (answer: object | null) =>
  ({ cards: [{ kind: "ask", ask: { answer, withdrawn: null } }] }) as unknown as Message;

describe("an ask", () => {
  const options = [{ label: "The first" }, { label: "The second" }];
  test.each([
    [{ chosen: [2] }, "2. The second"],
    [{ chosen: [1, 2] }, "1. The first; 2. The second"],
    [{ chosen: [1], words: "Early" }, "1. The first, and your own words"],
    [{ chosen: [], words: "Neither" }, "your own words"],
  ])("%j is %s", (answer, words) => {
    expect(answerWords({ options }, answer)).toBe(words);
  });

  test("from before its answer never takes the place of the answered one", () => {
    expect(isOlder(message(null), message({}))).toBe(true);
    expect(isOlder(message({}), message(null))).toBe(false);
  });
});
