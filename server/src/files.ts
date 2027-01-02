import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { ID } from "./ids.ts";
import { privateDir } from "./private.ts";

/*
 * Attachments: which are accepted, how they are kept on disk, and how they are served.
 */

interface FileType {
  type: string;
  /** Shown in the browser. Anything else is only ever a download. */
  inline: boolean;
  /** The bytes such a file starts with, at an offset. Checked for what the page displays itself. */
  magic?: { at: number; any: number[][] };
}

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const DOWNLOAD = { type: "application/octet-stream", inline: false };
const TEXT = { type: "text/plain; charset=utf-8", inline: true };
const FTYP = { at: 4, any: [ascii("ftyp")] };

/**
 * By extension. HTML and SVG are here as downloads: a browser would run them, so the Desk never
 * serves one as what it is. A type that is not listed is refused.
 */
const TYPES: Record<string, FileType> = {
  png: { type: "image/png", inline: true, magic: { at: 0, any: [[0x89, 0x50, 0x4e, 0x47]] } },
  jpg: { type: "image/jpeg", inline: true, magic: { at: 0, any: [[0xff, 0xd8, 0xff]] } },
  gif: { type: "image/gif", inline: true, magic: { at: 0, any: [ascii("GIF8")] } },
  webp: { type: "image/webp", inline: true, magic: { at: 8, any: [ascii("WEBP")] } },
  heic: { type: "image/heic", inline: true, magic: FTYP },
  avif: { type: "image/avif", inline: true, magic: FTYP },
  pdf: { type: "application/pdf", inline: true, magic: { at: 0, any: [ascii("%PDF-")] } },
  txt: TEXT,
  md: TEXT,
  log: TEXT,
  csv: TEXT,
  tsv: TEXT,
  json: TEXT,
  jsonl: TEXT,
  yaml: TEXT,
  toml: TEXT,
  patch: TEXT,
  diff: TEXT,
  mp3: { type: "audio/mpeg", inline: true },
  m4a: { type: "audio/mp4", inline: true },
  wav: { type: "audio/wav", inline: true },
  ogg: { type: "audio/ogg", inline: true },
  mp4: { type: "video/mp4", inline: true },
  mov: { type: "video/quicktime", inline: true },
  webm: { type: "video/webm", inline: true },
  html: DOWNLOAD,
  svg: DOWNLOAD,
  xml: DOWNLOAD,
  gpx: DOWNLOAD,
  kml: DOWNLOAD,
  ics: DOWNLOAD,
  eml: DOWNLOAD,
  zip: DOWNLOAD,
  docx: DOWNLOAD,
  xlsx: DOWNLOAD,
  pptx: DOWNLOAD,
  odt: DOWNLOAD,
  ods: DOWNLOAD,
};
const ALIASES: Record<string, string> = { jpeg: "jpg", heif: "heic", yml: "yaml", htm: "html" };

/** For a file picker's `accept`. */
export const ACCEPT = [...Object.keys(TYPES), ...Object.keys(ALIASES)]
  .map((extension) => `.${extension}`)
  .join(",");

export class FileRefused extends Error {
  constructor(
    readonly code: "type_refused" | "too_large" | "empty" | "storage_full" | "page_refused",
    message: string,
  ) {
    super(message);
  }
}

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

/** A name safe to show and to save under: no path, no control or direction characters. */
export function safeName(raw: string): string {
  const base = raw.normalize("NFC").split(/[/\\]/).pop() ?? "";
  const clean = base
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[<>:"|?*]/g, "_")
    .trim()
    .replace(/^\.+/, "");
  if (!clean) return "file";
  if (clean.length <= 120) return clean;
  const dot = clean.lastIndexOf(".");
  const extension = dot > 0 ? clean.slice(dot).slice(0, 12) : "";
  return clean.slice(0, 120 - extension.length) + extension;
}

export function typeOf(name: string): FileType {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const type = TYPES[ALIASES[extension] ?? extension];
  if (!type) {
    throw new FileRefused(
      "type_refused",
      extension ? `.${extension} files are not accepted here.` : "A file needs an extension.",
    );
  }
  return type;
}

function startsRight(head: Uint8Array, { magic }: FileType): boolean {
  if (!magic) return true;
  return magic.any.some((bytes) => bytes.every((byte, i) => head[magic.at + i] === byte));
}

interface Limits {
  file: number;
  total: number;
  used: number;
}

/** The files on disk, each under the id the Desk gave it. No name from outside is ever a path. */
export class BlobStore {
  readonly #dir: string;

  constructor(dataDir: string) {
    this.#dir = join(dataDir, "attachments");
    privateDir(this.#dir);
  }

  path(blob: string): string {
    if (!ID.test(blob)) throw new Error("Not an attachment id.");
    return join(this.#dir, blob);
  }

  /** Writes an upload to disk as it arrives, and keeps it only once it is whole and allowed. */
  async save(
    blob: string,
    name: string,
    body: AsyncIterable<Uint8Array>,
    limits: Limits,
  ): Promise<{ type: string; size: number; sha256: string }> {
    const type = typeOf(name);
    const kept = await this.keep(blob, body, limits, (head, size) => {
      if (size === 0) throw new FileRefused("empty", "That file is empty.");
      if (!startsRight(head, type)) {
        throw new FileRefused("type_refused", `${name} is not the kind of file its name says.`);
      }
    });
    return { type: type.type, ...kept };
  }

  /** The same for a file of any kind. `check` sees its first bytes and its size before it is kept. */
  async keep(
    blob: string,
    body: AsyncIterable<Uint8Array>,
    limits: Limits,
    check?: (head: Uint8Array, size: number) => void,
  ): Promise<{ size: number; sha256: string }> {
    const room = limits.total - limits.used;
    const path = this.path(blob);
    const partial = `${path}.part`;
    const hash = createHash("sha256");
    let size = 0;
    let head = new Uint8Array(0);
    const file = await open(partial, "wx", 0o600);
    try {
      for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > limits.file) {
          throw new FileRefused("too_large", `That file is over ${megabytes(limits.file)} MB.`);
        }
        if (size > room) {
          throw new FileRefused(
            "storage_full",
            `The Desk has no room for that file: its attachments may take up ${megabytes(limits.total)} MB in all. Messages without files still work. DESK_MAX_STORAGE_MB sets the limit.`,
          );
        }
        if (head.byteLength < 16) head = Buffer.concat([head, chunk.subarray(0, 16)]);
        hash.update(chunk);
        await file.write(chunk);
      }
      check?.(head, size);
      await file.sync();
      await file.close();
      await rename(partial, path);
    } catch (error) {
      await file.close().catch(() => {});
      await rm(partial, { force: true });
      throw error;
    }
    return { size, sha256: hash.digest("hex") };
  }

  /**
   * Removes what no attachment or page names: uploads that were cut off, and files whose upload was never
   * recorded. For the start of the server, when nothing is being uploaded. A store that names no
   * file at all is taken as a sign that something is wrong with the store, and only cut-off
   * uploads go.
   */
  sweep(named: string[]): number {
    const keep = new Set(named);
    const stray = readdirSync(this.#dir).filter((name) => {
      const id = name.replace(/\.part$/, "");
      return ID.test(id) && (id !== name || (keep.size > 0 && !keep.has(id)));
    });
    for (const name of stray) rmSync(join(this.#dir, name));
    return stray.length;
  }

  async remove(blob: string): Promise<void> {
    await rm(this.path(blob), { force: true });
  }

  /** Whether a file is there with the size the store recorded. */
  isWhole(blob: string, size: number): boolean {
    const path = this.path(blob);
    return existsSync(path) && statSync(path).size === size;
  }
}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}

/** The headers that let a browser show or save a file and never run it. */
export function servingHeaders(name: string, type: string): Record<string, string> {
  const { inline } = typeOf(name);
  const pdf = type === "application/pdf";
  return {
    "content-type": type,
    "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
    "x-content-type-options": "nosniff",
    // A browser's own PDF viewer does not open in a sandboxed page.
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'${pdf ? "" : "; sandbox"}`,
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "private, max-age=31536000, immutable",
  };
}
