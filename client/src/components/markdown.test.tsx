import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readDocument, readWords } from "@/lib/markdown.ts";
import { DocumentText, MessageText } from "./Markdown.tsx";

/* What reaches the page. React writes the elements out here, so a test reads what a browser gets. */

/** What copies code is drawn beside each piece of it, and has tests of its own in code.test.tsx. */
const CONTROL =
  /<button type="button" class="copy-code".*?<\/button><span role="status"[^>]*><\/span>/gsu;
const inner = (html: string) =>
  html
    .replace(/^<div[^>]*>/u, "")
    .replace(/<\/div>$/u, "")
    .replaceAll(CONTROL, "");
const page = (text: string) => inner(renderToStaticMarkup(<DocumentText text={text} />));
const chat = (text: string) => inner(renderToStaticMarkup(<MessageText text={text} />));
const both = (text: string) => page(text) + chat(text);
/** Every element in it, by name. What was escaped is words and is not counted. */
const elements = (html: string) =>
  new Set([...html.matchAll(/<([a-z][a-z0-9]*)/gu)].map((match) => match[1]));
/** Every attribute name inside a real tag. */
const attributes = (html: string) =>
  new Set(
    [...html.matchAll(/<[a-z][^>]*>/gu)].flatMap(([tag]) =>
      [...tag.matchAll(/\s([a-z-]+)=/giu)].map((match) => match[1]),
    ),
  );

describe("marks become elements", () => {
  test.each([
    ["# One", '<h1 data-level="1">One</h1>'],
    ["###### Six", '<h6 data-level="6">Six</h6>'],
    ["Under\n===", '<h1 data-level="1">Under</h1>'],
    ["a\n\nb", "<p>a</p><p>b</p>"],
    ["- a\n- b\n  1. c", "<ul><li>a</li><li>b<ol><li>c</li></ol></li></ul>"],
    ["- a\n\n- b", "<ul><li><p>a</p></li><li><p>b</p></li></ul>"],
    ["3. a\n4. b", '<ol start="3"><li>a</li><li>b</li></ol>'],
    ["> a\n>\n> > b", "<blockquote><p>a</p><blockquote><p>b</p></blockquote></blockquote>"],
    [
      "*a* **b** ~~c~~ `d`",
      '<p><em>a</em> <strong>b</strong> <del>c</del> <span class="with-copy"><code>d</code></span></p>',
    ],
    ["***", "<hr/>"],
    ["2 * 3 * 4, a ** b", "<p>2 * 3 * 4, a ** b</p>"],
    ["\\*as typed\\* &amp; so on", "<p>*as typed* &amp; so on</p>"],
    ["a  \nb\\\nc", "<p>a<br/>b<br/>c</p>"],
  ])("%p", (text, html) => {
    expect(page(text)).toBe(html);
  });

  test("code keeps every character, and scrolls by itself", () => {
    for (const text of ["```sh\nls **x**\n  <b>\n```", "    ls **x**\n      <b>"]) {
      const html = page(text);
      expect(html).toContain("<pre><code>ls **x**\n  &lt;b&gt;</code></pre>");
      expect(html).toStartWith(
        '<div class="with-copy"><div class="sideways" role="group" aria-label="Code" tabindex="0">',
      );
    }
  });

  test("a table has heads, rows and its columns' sides, and scrolls by itself", () => {
    const html = page("| a | b | c |\n|---|:-:|--:|\n| 1 | **2** | 3 |");
    expect(html).toStartWith('<div class="sideways" role="group" aria-label="Table" tabindex="0">');
    expect(html).toContain('<th scope="col">a</th><th scope="col" class="text-center">b</th>');
    expect(html).toContain(
      '<tbody><tr><td>1</td><td class="text-center"><strong>2</strong></td><td class="text-right">3</td></tr></tbody>',
    );
  });

  test("a task has its box, and other brackets stay", () => {
    const html = page("- [x] **packed**\n- [ ] booked\n- [y] no\n- [link](https://a.example)");
    expect(html.match(/<input[^>]*>/gu)).toEqual([
      '<input type="checkbox" disabled="" readOnly="" aria-label="Done" checked=""/>',
      '<input type="checkbox" disabled="" readOnly="" aria-label="Not done"/>',
    ]);
    expect(html).toContain("<div><strong>packed</strong></div>");
    expect(html).toContain("<li>[y] no</li>");
  });

  test("a message keeps its line breaks, and its headings stand below the thread's own", () => {
    expect(chat("a\nb")).toBe("<p>a<br/>b</p>");
    expect(page("a\nb")).toBe("<p>a\nb</p>");
    expect(chat("# One\n##### Five")).toBe(
      '<h3 data-level="1">One</h3><h6 data-level="5">Five</h6>',
    );
  });
});

describe("links", () => {
  const SAFE = 'target="_blank" rel="noopener noreferrer"';
  test.each([
    ["[the page](https://a.example/x)", "https://a.example/x", "the page"],
    ["<https://a.example>", "https://a.example", "https://a.example"],
    ["[write](mailto:sam@example.com)", "mailto:sam@example.com", "write"],
    ["[HTTPS](HTTPS://a.example)", "HTTPS://a.example", "HTTPS"],
    ["[ref]\n\n[ref]: http://a.example", "http://a.example", "ref"],
  ])("%p is one, and opens apart from the page", (text, href, label) => {
    expect(both(text).split(`<a href="${href}" ${SAFE}>${label}</a>`)).toHaveLength(3);
  });
  test("a bare address ends before the punctuation around it", () => {
    expect(page("(see https://a.example/a_(b)).")).toBe(
      `<p>(see <a href="https://a.example/a_(b)" ${SAFE}>https://a.example/a_(b)</a>).</p>`,
    );
  });
  test("the name of a file is not taken for a site", () => {
    expect(page("notes.md and sam@example.com")).toBe("<p>notes.md and sam@example.com</p>");
  });

  test.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](<  javascript:alert(1)>)",
    "[x](<java\tscript:alert(1)>)",
    "[x](\u0001javascript:alert(1))",
    "[x](&#106;avascript:alert(1))",
    "[x](&#x6A;avascript&colon;alert(1))",
    "[x](javascript&#58;alert(1))",
    "[x](java&Tab;script:alert(1))",
    "[x](java&NewLine;script:alert(1))",
    "[x](javascript\\:alert(1))",
    "[x](%6Aavascript:alert(1))",
    "[x][r]\n\n[r]: javascript:alert(1)",
    "<javascript:alert(1)>",
    "javascript:alert(1)",
    "[x](vbscript:msgbox(1))",
    "[x](VBScript:msgbox(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](data:text/html;base64,PHNjcmlwdD4=)",
    "![x](data:image/png;base64,iVBORw0KGgo=)",
    "![x](javascript:alert(1))",
    "[x](file:///etc/hosts)",
    "[x](ftp://a.example)",
    "[x](blob:a.example/1)",
    "[x](//a.example)",
    "[x](/api/me)",
    "[x](other.md)",
    "[x](#part)",
    "[x](https://[)",
  ])("%p leads nowhere and stays words", (text) => {
    const html = both(text);
    expect(elements(html)).toEqual(new Set(["p"]));
    expect(attributes(html).has("href")).toBe(false);
    expect(html).toMatch(/x|script/u);
  });
});

describe("HTML is only ever words", () => {
  test.each([
    "<script>alert(1)</script>",
    "text <script>alert(1)</script> text",
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)" onclick="alert(1)">x</a>',
    '<svg onload="alert(1)"><animate onbegin=alert(1)></svg>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<div style="position:fixed;inset:0">over the page</div>',
    "<!-- a comment -->",
    "<style>*{display:none}</style>",
    "<b>bold</b>",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "<scr<script>ipt>alert(1)</scr</script>ipt>",
  ])("%p", (text) => {
    const html = both(text);
    expect([...elements(html)].filter((name) => name !== "p" && name !== "br")).toEqual([]);
    expect(attributes(html).size).toBe(0);
    expect(html).toContain("&lt;");
  });
  test("in a table, a list, a heading, a quote and a link's words", () => {
    const bad = '<img src=x onerror="alert(1)">';
    const html = both(
      `| ${bad} |\n|---|\n| <script>alert(1)</script> |\n\n- ${bad}\n\n# ${bad}\n\n> ${bad}\n\n[${bad}](https://a.example)`,
    );
    expect(elements(html).has("script")).toBe(false);
    expect(elements(html).has("img")).toBe(false);
    expect(attributes(html).has("onerror")).toBe(false);
    expect(html).toContain("<td>&lt;script&gt;alert(1)&lt;/script&gt;</td>");
  });
  test("nothing in a fence's first line or a link's address leaves its place", () => {
    expect(elements(both('```"><script>alert(1)</script>\nx\n```'))).toEqual(
      new Set(["div", "pre", "code"]),
    );
    const html = both('[x](https://a.example/"onmouseover="alert(1)) [y](https://a.example "t")');
    expect(attributes(html)).toEqual(new Set(["href", "target", "rel"]));
  });
});

describe("a picture is never loaded", () => {
  test.each([
    ["![the hut](https://a.example/hut.png)", ">the hut</a>"],
    ["![](https://a.example/hut.png)", ">https://a.example/hut.png</a>"],
    ["![the *old* hut][h]\n\n[h]: https://a.example/hut.png", ">the old hut</a>"],
  ])("%p is a link to it", (text, end) => {
    const html = both(text);
    expect(elements(html)).toEqual(new Set(["p", "a"]));
    expect(attributes(html)).toEqual(new Set(["href", "target", "rel"]));
    expect(html).toContain(`href="https://a.example/hut.png"`);
    expect(html).toContain(end);
  });
  test("inside a link, its words are the link's", () => {
    const html = page("[![build](https://a.example/b.svg)](https://b.example)");
    expect(html).toBe(
      '<p><a href="https://b.example" target="_blank" rel="noopener noreferrer">build</a></p>',
    );
  });
});

describe("hostile text is read in one pass", () => {
  // At the longest a message may be. Some of these took seconds in an earlier reader.
  test.each([
    ["closing brackets", `http://${")".repeat(20_000)}`],
    ["brackets and full stops", `http://a${").".repeat(10_000)}`],
    ["opening brackets", "[".repeat(20_000)],
    ["links with no end", "[x](http://a".repeat(1600)],
    ["pictures with no end", "![[]()".repeat(3000)],
    ["fences with no end", "```x\n".repeat(4000)],
    ["quotes in quotes", ">".repeat(20_000)],
    ["lists in lists", "- ".repeat(10_000)],
    ["bold in bold", "*a **b ".repeat(2800)],
    ["bold in bold, closed", `${"*a **b ".repeat(1400)}${"c** d* ".repeat(1400)}`],
    ["tags with no end", "<a ".repeat(6000)],
  ])("%s", (_, text) => {
    const started = performance.now();
    const html = chat(text);
    expect(performance.now() - started).toBeLessThan(1000);
    let depth = 0;
    let deepest = 0;
    for (const [tag] of html.matchAll(/<\/?[a-z][^>]*>/gu)) {
      if (!tag.endsWith("/>")) {
        depth += tag.startsWith("</") ? -1 : 1;
      }
      deepest = Math.max(deepest, depth);
    }
    expect(deepest).toBeLessThan(250);
  });

  test("a file of 1 MB begins at once, and all of it is there", () => {
    const part =
      "## Part\n\nSome **bold** words and `code`.\n\n- one\n  - two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n";
    const text = part.repeat(Math.ceil((1024 * 1024) / part.length));
    const started = performance.now();
    const html = page(text);
    const took = performance.now() - started;
    console.log(`1 MB: the beginning in ${Math.round(took)} ms`);
    expect(took).toBeLessThan(3000);
    // Only the beginning is drawn in this first step.
    expect(html.match(/<h2/gu)?.length).toBe(10);
    expect(readDocument(text).blocks).toHaveLength(4 * Math.ceil(text.length / part.length));
  });
  test("a paragraph of 1 MB is shown as typed", () => {
    const text = "[".repeat(1024 * 1024);
    expect(readWords(text, {})).toEqual([{ kind: "text", tag: "", text, children: [] }]);
  });
});
