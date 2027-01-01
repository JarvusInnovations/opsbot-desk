import type { Attachment, Page } from "@opsbot-desk/server/api";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { fileUrl } from "@/lib/api.ts";
import { count, size } from "@/lib/format.ts";
import { OPENED_HERE, type Opened, kindOf, withOpened } from "@/lib/opened.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

const CARD =
  "border-line bg-page rounded-input hover:border-ink mt-2 grid min-h-[3.25rem] grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 border px-4 py-3";

/** A link that opens something over the chat. The app stays where it is. */
function Opens({
  opened,
  className,
  children,
}: {
  opened: Opened;
  className?: string;
  children: ReactNode;
}) {
  const { search } = useLocation();
  return (
    <Link
      to={{ search: withOpened(new URLSearchParams(search), opened).toString() }}
      state={OPENED_HERE}
      aria-haspopup="dialog"
      className={className}
    >
      {children}
    </Link>
  );
}

function Pictures({ files }: { files: Attachment[] }) {
  return (
    <div
      className={cn(
        "rounded-image mb-2 grid w-full min-w-[min(17rem,58vw)] gap-1 overflow-hidden",
        files.length === 2 && "grid-cols-2",
        files.length > 2 && "grid-cols-3",
      )}
    >
      {files.map((file) => (
        <Opens key={file.id} opened={{ kind: "picture", id: file.id }}>
          <img
            src={fileUrl(file.id)}
            alt={file.name}
            className="bg-line aspect-4/3 w-full object-cover"
          />
        </Opens>
      ))}
    </div>
  );
}

/** A file by name. What can be shown opens over the chat, and anything else is saved. */
export function FileLink({
  file,
  isExact = false,
  className,
  children,
}: {
  file: Attachment;
  /** For a yes to the file itself. HTML is then saved: what it shows can differ from what is in it. */
  isExact?: boolean;
  className: string;
  children: ReactNode;
}) {
  const kind = kindOf(file);
  if (!kind || (isExact && kind === "html")) {
    return (
      <a href={fileUrl(file.id)} download={file.name} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Opens opened={{ kind, id: file.id }} className={className}>
      {children}
    </Opens>
  );
}

/** What the person attached: pictures side by side, then the other files by name. */
export function SentFiles({ files }: { files: Attachment[] }) {
  const pictures = files.filter((file) => file.image);
  return (
    <>
      {pictures.length > 0 && <Pictures files={pictures} />}
      {files
        .filter((file) => !file.image)
        .map((file) => (
          <FileLink
            key={file.id}
            file={file}
            className="min-h-tap text-hint flex items-center gap-2"
          >
            <Icon name="file" size={18} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <b>{file.name}</b> <span className="text-muted">{size(file.size)}</span>
            </span>
          </FileLink>
        ))}
    </>
  );
}

/** What the bot made: each file is a card of its own. */
export function FileCards({ files }: { files: Attachment[] }) {
  const pictures = files.filter((file) => file.image);
  return (
    <>
      {pictures.length > 0 && (
        <div className="mt-2">
          <Pictures files={pictures} />
        </div>
      )}
      {files
        .filter((file) => !file.image)
        .map((file) => (
          <FileLink key={file.id} file={file} className={CARD}>
            <Icon name="file" />
            <span>
              <b className="block font-semibold [overflow-wrap:anywhere]">{file.name}</b>
              <span className="text-hint text-muted block">{size(file.size)}</span>
            </span>
          </FileLink>
        ))}
    </>
  );
}

/** A folder the bot made to be looked at, by its title. */
export function PageCard({ page }: { page: Page }) {
  return (
    <Opens opened={{ kind: "page", id: page.id }} className={CARD}>
      <Icon name="page" />
      <span>
        <b className="block font-semibold [overflow-wrap:anywhere]">{page.title}</b>
        <span className="text-hint text-muted block">
          Page · {count(page.files, "file")} · {size(page.size)}
        </span>
      </span>
    </Opens>
  );
}
