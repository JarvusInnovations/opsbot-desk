import { expect, test } from "bun:test";
import type { Reference, Work } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { LitContext } from "@/lib/lit.ts";
import { ReferencesContext, withReferences } from "@/lib/references.ts";
import { WorkCard } from "./WorkCard.tsx";

/* The pull requests and issues of a worker, under its card. */

const reference = (number: number, change: Partial<Reference> = {}): Reference => ({
  id: `r${number}`,
  repo: "example/trail",
  number,
  type: "pr",
  tag: "TRAIL",
  state: "open",
  title: `Pull ${number}`,
  checks: "passing",
  review: null,
  conflicts: false,
  merge: null,
  looked: null,
  check_list: [],
  check_count: 0,
  opened_at: "2026-01-05T11:00:00.000Z",
  rev: 1,
  ...change,
});
const work = (change: Partial<Work> = {}): Work => ({
  id: "w",
  thread: "t",
  message: "m",
  label: "Builder: night colors",
  kind: "builder",
  state: "running",
  started_at: "2026-01-05T11:00:00.000Z",
  ended_at: null,
  last_at: "2026-01-05T12:00:00.000Z",
  steps: 4,
  step: "Edit map.ts",
  link: null,
  outcome: null,
  waits_on: null,
  more_at: null,
  for: [],
  references: [
    reference(12),
    reference(7, { type: "issue", state: "unknown", title: null, checks: null }),
  ],
  rev: 1,
  ...change,
});

test.each([
  ["while it runs", work()],
  ["once it ended", work({ state: "finished", ended_at: "2026-01-05T12:00:00.000Z" })],
])("they are the cards that a message's are, in their order, %s", (_, shown) => {
  const html = renderToStaticMarkup(<WorkCard work={shown} />);
  expect([...html.matchAll(/href="([^"]*)"/gu)].map(([, href]) => href)).toEqual([
    "https://github.com/example/trail/pull/12",
    "https://github.com/example/trail/issues/7",
  ]);
  expect(html).toContain('aria-label="Pull 12. TRAIL PR#12, Open, Checks passing"');
  expect(html).toContain('aria-label="TRAIL#7. State not known"');
  expect(html.indexOf("night colors")).toBeLessThan(html.indexOf("Pull 12"));
  expect(html).not.toContain("<button");
});

test("they follow what the page knows better, and have a place the drawer leads to", () => {
  const merged = reference(12, { state: "merged", checks: null, rev: 2 });
  const html = renderToStaticMarkup(
    <ReferencesContext value={withReferences({}, [merged])}>
      <LitContext value="w-r12">
        <WorkCard work={work()} />
      </LitContext>
    </ReferencesContext>,
  );
  expect(html).toContain("TRAIL PR#12, Merged");
  expect(html).toMatch(/id="c-w-r12"[^>]*class="[^"]*outline-ink/u);
  expect(html).not.toMatch(/id="c-w-r7"[^>]*class="[^"]*outline-ink/u);
});
