import { startTransition, useEffect, useRef, useState } from "react";
import { CallFailed, fileUrl, readFile } from "@/lib/api.ts";
import { isMarkdown } from "@/lib/file.ts";
import { Guard } from "./Guard.tsx";
import { Icon } from "./Icon.tsx";
import { DocumentText } from "./Markdown.tsx";

type Opened = { name: string; text: string | null } | { problem: string };

/** One text file, read on the page. The page fetches it itself, so no other window is involved. */
export function FileSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [file, setFile] = useState<Opened | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let current = true;
    readFile(id).then(
      // In small steps, so a long file holds up neither the page nor its Close button.
      (opened) =>
        startTransition(() => {
          if (current) {
            setFile(opened);
          }
        }),
      (error: unknown) =>
        current &&
        setFile({
          problem: error instanceof CallFailed ? error.message : "The file did not open.",
        }),
    );
    return () => {
      current = false;
    };
  }, [id]);

  const opened = file && "name" in file ? file : null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="file-name"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 h-[94dvh] max-h-none w-full max-w-none flex-col overflow-hidden rounded-t-card border p-0 open:flex max-md:top-auto max-md:bottom-0 md:m-auto md:h-[min(60rem,90dvh)] md:w-[min(48rem,92vw)]"
    >
      <header className="border-line flex items-center gap-2 border-b py-2 pr-2 pl-4">
        <h2
          id="file-name"
          className="line-clamp-2 min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]"
        >
          {opened?.name ?? "File"}
        </h2>
        {opened && (
          <a href={fileUrl(id)} download={opened.name} className="pill shrink-0">
            Download
          </a>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Close file"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </header>
      <div
        // The keyboard has to be able to scroll a long file.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        role="region"
        aria-labelledby="file-name"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] -outline-offset-3"
      >
        {!file && (
          <p role="status" className="text-hint text-muted">
            Opening
          </p>
        )}
        {file && "problem" in file && <p role="alert">{file.problem}</p>}
        {opened?.text === null && (
          <p>This kind of file cannot be read here. Download it instead.</p>
        )}
        {opened && opened.text !== null && (
          <Guard instead={<p role="alert">This file cannot be shown. Download it instead.</p>}>
            {isMarkdown(opened.name) ? (
              <DocumentText text={opened.text} />
            ) : (
              <pre className="text-hint font-mono [overflow-wrap:anywhere] whitespace-pre-wrap">
                {opened.text}
              </pre>
            )}
          </Guard>
        )}
      </div>
    </dialog>
  );
}
