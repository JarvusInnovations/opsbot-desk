// Packs a folder as a page for the Desk: one line of JSON that lists the files, then the bytes of
// each in that order. Node 22, no dependencies. Nothing is sent from here.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { basename, join } from "node:path";

const MB = 1024 * 1024;
/** The server's own limits. It holds to them whatever is sent. */
const MOST = { files: 500, bytes: 50 * MB, fileBytes: 25 * MB, path: 400, title: 200 };
const SKIPPED = new Set([".git", ".DS_Store"]);

/** Why a folder cannot be a page, in words for the one who named it. */
export class PageProblem extends Error {}

/** Every file below a folder, with its path in the page. Links are refused and never followed. */
function filesIn(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !SKIPPED.has(entry.name))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = prefix + entry.name;
      if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\\ufffd]/u.test(entry.name)) {
        throw new PageProblem(`a name in the page has a character it may not: ${path}`);
      }
      if (entry.isSymbolicLink()) throw new PageProblem(`${path} is a link: copy the file itself`);
      if (entry.isDirectory()) return filesIn(join(dir, entry.name), `${path}/`);
      if (!entry.isFile()) throw new PageProblem(`${path} is not a file`);
      if (path.length > MOST.path) throw new PageProblem(`the path ${path} is too long`);
      return [path];
    });
}

/** A file's bytes. What was a file a moment ago and is a link by now is not followed. */
function read(file, path) {
  let open;
  try {
    open = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    throw new PageProblem(`${path} cannot be read (${error.code})`);
  }
  try {
    const now = fstatSync(open);
    if (!now.isFile()) throw new PageProblem(`${path} is not a file`);
    if (now.size > MOST.fileBytes)
      throw new PageProblem(`${path} is over ${MOST.fileBytes / MB} MB`);
    return readFileSync(open);
  } finally {
    closeSync(open);
  }
}

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const letter = (code) => (code <= 0x10ffff ? String.fromCodePoint(code) : "");

/** The words in an HTML file's `<title>`. */
function titleIn(html) {
  const words = /<title(?:\s[^>]*)?>([^<]*)<\/title/i.exec(html)?.[1] ?? "";
  return words.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, ten, hex, name) => {
    if (ten) return letter(Number(ten));
    if (hex) return letter(Number.parseInt(hex, 16));
    return NAMED[name.toLowerCase()] ?? all;
  });
}

const line = (text) => text.replace(/[\p{C}\p{Z}]+/gu, " ").trim();

/** A folder as the body of an upload. `title` is the one that was asked for, if any. */
export function packPage(dir, title) {
  if (lstatSync(dir).isSymbolicLink())
    throw new PageProblem("the folder is a link: name the folder itself");
  const paths = filesIn(dir);
  if (!paths.includes("index.html"))
    throw new PageProblem("the folder has no index.html at its root");
  if (paths.length > MOST.files) {
    throw new PageProblem(
      `the folder has ${paths.length} files, and a page may have ${MOST.files}`,
    );
  }
  const bodies = [];
  let total = 0;
  for (const path of paths) {
    const body = read(join(dir, path), path);
    total += body.length;
    if (total > MOST.bytes)
      throw new PageProblem(`the folder is over ${MOST.bytes / MB} MB in all`);
    bodies.push(body);
  }
  const index = bodies[paths.indexOf("index.html")].toString("utf8");
  const name = line(title ?? "") || line(titleIn(index)) || line(basename(dir)) || "Page";
  const list = {
    title: [...name].slice(0, MOST.title / 2).join(""),
    files: paths.map((path, i) => ({ path, size: bodies[i].length })),
  };
  return Buffer.concat([Buffer.from(`${JSON.stringify(list)}\n`), ...bodies]);
}
