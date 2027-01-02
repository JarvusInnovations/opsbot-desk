import { describe, expect, test } from "bun:test";
import type { Ask, Work } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { runsOf } from "@/lib/code.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk } from "@/lib/desk.ts";
import { Annotations } from "@/pages/EventPadPage.tsx";
import { AskCard } from "./AskCard.tsx";
import { CodeWords, Written, WrittenStill } from "./Code.tsx";
import { MessageText } from "./Markdown.tsx";
import { WorkCard } from "./WorkCard.tsx";

/* Code in backticks, wherever somebody wrote it, and the control that copies it. */

const html = (what: React.ReactNode) =>
  renderToStaticMarkup(<DeskContext value={new Desk()}>{what}</DeskContext>);
const codes = (shown: string) =>
  [...shown.matchAll(/<code>(.*?)<\/code>/gsu)].map(([, code]) => code);
const controls = (shown: string) =>
  [...shown.matchAll(/class="copy-code" aria-label="([^"]*)"/gu)].map(([, name]) => name);

const plain = (text: string) =>
  runsOf(text).map((run) => (run.isCode ? { code: run.text } : run.text));

describe("words with code in them", () => {
  test.each<[string, (string | { code: string })[]]>([
    ["Nothing here", ["Nothing here"]],
    ["Run `npm test` now", ["Run ", { code: "npm test" }, " now"]],
    ["`a``b`", [{ code: "a" }, { code: "b" }]],
    ["One ` alone", ["One ` alone"]],
    ["`a` and ` alone", [{ code: "a" }, " and ` alone"]],
    ["`a\nb`", ["`a\nb`"]],
    ["``", ["``"]],
    ["`**a** [b](https://a.example)`", [{ code: "**a** [b](https://a.example)" }]],
  ])("%p", (text, runs) => {
    expect(plain(text)).toEqual(runs);
  });

  test("without code are as they were", () => {
    for (const text of ["Save it.", "One ` alone", "<b>a</b> **b**"]) {
      expect(html(<Written text={text} />)).toBe(renderToStaticMarkup(<>{text}</>));
    }
  });

  test("have a control for each piece, named for what it copies", () => {
    const shown = html(<Written text="Run `npm test`, then `git push`" />);
    expect(codes(shown)).toEqual(["npm test", "git push"]);
    expect(controls(shown)).toEqual(["Copy: npm test", "Copy: git push"]);
  });

  test("have none in a link, a button or a list", () => {
    for (const shown of [
      html(<CodeWords text="Run `npm test`" still />),
      html(<WrittenStill text="Run `npm test`" />),
    ]) {
      expect(shown).toBe("<span><span>Run </span><code>npm test</code></span>");
    }
  });

  test("show HTML, a link and a thread in code as they were typed", () => {
    const thread = `thread:${"a".repeat(20)}`;
    for (const text of ["<img src=x onerror=alert(1)>", "https://a.example/b", thread]) {
      for (const shown of [
        html(<Written text={`See \`${text}\``} />),
        html(<WrittenStill text={`See \`${text}\``} />),
        html(<MessageText text={`See \`${text}\``} />),
      ]) {
        expect(codes(shown)).toEqual([text.replaceAll("<", "&lt;").replaceAll(">", "&gt;")]);
        expect(shown).not.toMatch(/<a |<img/u);
      }
    }
  });
});

describe("a message", () => {
  test("has the control on code in a line and on a block, and not on code in a link", () => {
    const shown = html(
      <MessageText
        text={"Run `npm test`.\n\n```sh\na\n  b\n```\n\n[the `c` page](https://a.example)"}
      />,
    );
    expect(codes(shown)).toEqual(["npm test", "a\n  b", "c"]);
    expect(controls(shown)).toEqual(["Copy: npm test", "Copy this code"]);
  });
});

describe("cards and the like", () => {
  const ask: Ask = {
    id: "a",
    thread: "t",
    message: "m",
    text: "Run `one`?",
    why: "Since `two` ended",
    blocks: "The `three` job",
    if_silent: "I run `four`",
    options: [
      { label: "With `five`", leads: "As `six` does" },
      { label: "No", leads: null },
    ],
    recommended: 1,
    multi: false,
    allow_none: false,
    asked_at: "2026-01-05T12:00:00.000Z",
    answer: null,
    withdrawn: null,
  } as unknown as Ask;
  test("an ask has it in all its words, and no button in the buttons that answer", () => {
    const shown = html(<AskCard ask={ask} now={Date.parse(ask.asked_at)} />);
    expect(codes(shown).toSorted()).toEqual(["five", "four", "one", "six", "three", "two"]);
    expect(controls(shown).toSorted()).toEqual([
      "Copy: four",
      "Copy: one",
      "Copy: three",
      "Copy: two",
    ]);
  });

  test("a worker's label and what came of it have it", () => {
    const work = {
      id: "w",
      label: "Fix `a`",
      outcome: "`b` passes",
      state: "finished",
      started_at: "2026-01-05T12:00:00.000Z",
      ended_at: "2026-01-05T13:00:00.000Z",
      last_at: "2026-01-05T13:00:00.000Z",
      link: null,
      for: [],
      references: [],
    } as unknown as Work;
    expect(codes(html(<WorkCard work={work} />))).toEqual(["a", "b"]);
  });

  test("an annotation of an event has it, and its address of a page is still a link", () => {
    const shown = html(
      <Annotations
        all={[
          { label: "dial in", value: "`123 456#`" },
          { label: "agenda", value: "https://a.example/b" },
        ]}
      />,
    );
    expect(controls(shown)).toEqual(["Copy: 123 456#"]);
    expect(shown).toContain('<a href="https://a.example/b"');
  });
});
