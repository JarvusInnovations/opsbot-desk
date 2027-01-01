import type { Attachment } from "@opsbot-desk/server/api";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { fileUrl } from "@/lib/api.ts";
import { isReadable } from "@/lib/file.ts";
import { size } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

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
        <a key={file.id} href={fileUrl(file.id)} target="_blank" rel="noreferrer">
          <img
            src={fileUrl(file.id)}
            alt={file.name}
            className="bg-line aspect-4/3 w-full object-cover"
          />
        </a>
      ))}
    </div>
  );
}

/** A file by name. Text opens on the page, over the chat, and anything else is saved. */
export function FileLink({
  file,
  className,
  children,
}: {
  file: Attachment;
  className: string;
  children: ReactNode;
}) {
  const { search } = useLocation();
  if (!isReadable(file)) {
    return (
      <a href={fileUrl(file.id)} download={file.name} className={className}>
        {children}
      </a>
    );
  }
  const params = new URLSearchParams(search);
  params.set("file", file.id);
  return (
    <Link to={{ search: params.toString() }} aria-haspopup="dialog" className={className}>
      {children}
    </Link>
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
          <FileLink
            key={file.id}
            file={file}
            className="border-line bg-page rounded-input hover:border-ink mt-2 grid min-h-[3.25rem] grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 border px-4 py-3"
          >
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
