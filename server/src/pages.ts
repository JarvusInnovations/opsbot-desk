import { LIMITS } from "./api.ts";
import { type BlobStore, FileRefused } from "./files.ts";
import { newId } from "./ids.ts";
import type { NewPage } from "./store/store.ts";

/*
 * Pages: how a folder comes in, and what each of its files is served as. A page arrives in one
 * request: a line of JSON that says what is in it, then the bytes of every file in that order.
 */

/** The longest first line: 500 paths of the greatest length, each up to four bytes a letter. */
const LINE_BYTES = 1024 * 1024;

export interface PageList {
  title: string;
  files: { path: string; size: number }[];
}

const refuse = (message: string) => new FileRefused("page_refused", message);

/** Whether a path stays in its folder and can be read for what it is. */
function isPlainPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= LIMITS.pagePath &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\\]/u.test(path) &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

const isSize = (size: unknown): size is number => Number.isSafeInteger(size) && Number(size) >= 0;

/** Reads the first line, and refuses a page that is not one before any of it is kept. */
export function readList(line: string): PageList {
  let list: unknown;
  try {
    list = JSON.parse(line);
  } catch {
    throw refuse("A page begins with one line of JSON that lists its files.");
  }
  const { title, files } = (list ?? {}) as { title?: unknown; files?: unknown };
  const name = typeof title === "string" ? title.replace(/[\p{C}\p{Z}]+/gu, " ").trim() : "";
  if (!name || name.length > LIMITS.title) {
    throw refuse(`A page needs a title of at most ${LIMITS.title} characters.`);
  }
  if (!Array.isArray(files) || files.length === 0) throw refuse("A page needs files.");
  if (files.length > LIMITS.pageFiles) {
    throw refuse(`A page may have ${LIMITS.pageFiles} files. This one has ${files.length}.`);
  }
  const seen = new Set<string>();
  let total = 0;
  const kept = (files as { path?: unknown; size?: unknown }[]).map((file) => {
    const { path: raw, size } = file ?? {};
    if (!isPlainPath(raw)) throw refuse(`That is not a path in a page: ${JSON.stringify(raw)}`);
    if (!isSize(size)) throw refuse(`${raw} has no size.`);
    if (size > LIMITS.pageFileBytes) throw refuse(`${raw} is over the limit for one file.`);
    const path = raw.normalize("NFC");
    if (seen.has(path)) throw refuse(`${path} is in the page twice.`);
    seen.add(path);
    total += size;
    return { path, size };
  });
  if (total > LIMITS.pageBytes) throw refuse("That page is over the limit for all its files.");
  if (!seen.has("index.html")) throw refuse("A page needs an index.html at its root.");
  return { title: name, files: kept };
}

/** Takes an upload apart as it arrives. */
class Reader {
  readonly #chunks: AsyncIterator<Uint8Array>;
  #rest: Uint8Array = new Uint8Array(0);

  constructor(body: AsyncIterable<Uint8Array>) {
    this.#chunks = body[Symbol.asyncIterator]();
  }

  /** Whether there is a byte to take, once the next has come. */
  async #more(): Promise<boolean> {
    while (this.#rest.byteLength === 0) {
      const { done, value } = await this.#chunks.next();
      if (done) return false;
      this.#rest = value;
    }
    return true;
  }

  async line(): Promise<string> {
    const parts: Uint8Array[] = [];
    let length = 0;
    while (await this.#more()) {
      const end = this.#rest.indexOf(10);
      const part = end < 0 ? this.#rest : this.#rest.subarray(0, end);
      this.#rest = this.#rest.subarray(end < 0 ? part.byteLength : end + 1);
      parts.push(part);
      length += part.byteLength;
      if (length > LINE_BYTES) break;
      if (end >= 0) return Buffer.concat(parts).toString("utf8");
    }
    throw refuse("A page begins with one line of JSON that lists its files.");
  }

  async *take(size: number): AsyncGenerator<Uint8Array> {
    let left = size;
    while (left > 0) {
      if (!(await this.#more())) throw refuse("The page did not arrive whole.");
      const part = this.#rest.subarray(0, left);
      this.#rest = this.#rest.subarray(part.byteLength);
      left -= part.byteLength;
      yield part;
    }
  }

  async isAtEnd(): Promise<boolean> {
    return !(await this.#more());
  }
}

/** Writes every file of a page to disk, or none. The store does not know of it yet. */
export async function savePage(
  blobs: BlobStore,
  body: AsyncIterable<Uint8Array>,
  room: { total: number; used: number },
): Promise<NewPage> {
  const reader = new Reader(body);
  const { title, files } = readList(await reader.line());
  const saved: NewPage["files"] = [];
  let { used } = room;
  try {
    for (const { path, size } of files) {
      const blob = newId();
      const limits = { file: LIMITS.pageFileBytes, total: room.total, used };
      const kept = await blobs.keep(blob, reader.take(size), limits);
      saved.push({ path, blob, ...kept });
      used += size;
    }
    if (!(await reader.isAtEnd())) throw refuse("The page holds more than its list says.");
    return { id: newId(), title, files: saved };
  } catch (error) {
    await dropFiles(blobs, saved);
    throw error;
  }
}

export async function dropFiles(blobs: BlobStore, files: NewPage["files"]): Promise<void> {
  for (const { blob } of files) await blobs.remove(blob);
}

const TEXT = "text/plain; charset=utf-8";
const HTML = "text/html; charset=utf-8";
const SCRIPT = "text/javascript; charset=utf-8";

/** What a file of a view is served as, by its extension. Anything else is a download. */
const TYPES: Record<string, string> = {
  html: HTML,
  htm: HTML,
  css: "text/css; charset=utf-8",
  js: SCRIPT,
  mjs: SCRIPT,
  json: "application/json",
  map: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  vtt: "text/vtt; charset=utf-8",
  txt: TEXT,
  md: TEXT,
  csv: TEXT,
  tsv: TEXT,
};

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

export const isHtml = (name: string): boolean => TYPES[extensionOf(name)] === HTML;

/** What a view may do. The viewer's frame has the same words in its `sandbox`. */
const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

/**
 * The headers of a view. It may run scripts and has no origin, so it is nobody to the Desk. `host`
 * and `base` are where its own files are, the one place it may load anything from.
 */
export function viewHeaders(name: string, host: string, base: string): Record<string, string> {
  const type = TYPES[extensionOf(name)];
  // A host that cannot be written in a policy, such as an IPv6 one in development.
  const own = /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? host + base : "'self'";
  const from = `${own} data: blob:`;
  return {
    "content-type": type ?? "application/octet-stream",
    "content-disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
    "content-security-policy": [
      SANDBOX,
      "default-src 'none'",
      `script-src ${from} 'unsafe-inline'`,
      `style-src ${from} 'unsafe-inline'`,
      `img-src ${from}`,
      `font-src ${from}`,
      `media-src ${from}`,
      "connect-src 'none'",
      "form-action 'none'",
      "frame-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'self'",
    ].join("; "),
    // To the browser the view is another origin than its own files, so they have to allow it. Fonts
    // and script modules are asked for by name, as the origin `null`.
    "cross-origin-resource-policy": type === HTML ? "same-origin" : "cross-origin",
    "access-control-allow-origin": "null",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // Not longer, since the policy is kept with the file.
    "cache-control": "private, max-age=3600",
  };
}
