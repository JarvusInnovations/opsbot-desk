import {
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import type { Message } from "@opsbot-desk/server/api";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { type DraftFile, EMPTY_DRAFT } from "@/lib/desk.ts";
import { filesIn } from "@/lib/file-drag.ts";
import { newLineInList } from "@/lib/list-lines.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

export interface ComposerHandle {
  focus: () => void;
}

function Attached({ files, onRemove }: { files: DraftFile[]; onRemove: (key: string) => void }) {
  return (
    <ul aria-label="Attached" className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none]">
      {files.map((file) => (
        <li
          key={file.key}
          className={cn(
            "border-control bg-card rounded-input text-hint flex max-w-56 shrink-0 items-center gap-2 border pl-2",
            file.state === "failed" && "border-ink border-dashed",
          )}
        >
          {file.preview ? (
            <img
              src={file.preview}
              alt={file.name}
              className={cn(
                "rounded-tight h-[1.7rem] w-[2.2rem] object-cover",
                file.state === "sending" && "opacity-50",
              )}
            />
          ) : (
            <>
              <Icon name="file" size={18} />
              <span className="truncate">{file.name}</span>
            </>
          )}
          {file.state === "sending" && <span className="text-muted">Uploading</span>}
          {file.state === "failed" && (
            <span role="alert" className="min-w-0 truncate" title={file.problem ?? ""}>
              Not attached: {file.problem}
            </span>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${file.name}`}
            onClick={() => onRemove(file.key)}
          >
            <Icon name="close" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Enter starts a new line, as it does by itself. With Ctrl or Cmd it sends. */
const sendOnCtrlEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
};

/**
 * In a list, a new line begins the next item. This event comes for every new line, also from a phone's
 * keyboard that names no key, and not for the keys that send.
 */
const goOnWithList = (event: InputEvent) => {
  const area = event.target;
  if (
    !(area instanceof HTMLTextAreaElement) ||
    event.isComposing ||
    (event.inputType !== "insertLineBreak" && event.inputType !== "insertParagraph")
  ) {
    return;
  }
  const { value, selectionStart, selectionEnd, maxLength } = area;
  const change = newLineInList(value, selectionStart, selectionEnd);
  if (!change) {
    return;
  }
  const { from, to, insert } = change;
  if (value.length - (to - from) + insert.length > maxLength) {
    return;
  }
  event.preventDefault();
  area.setSelectionRange(from, to);
  // Deprecated, and the only way to change the text that the browser's own undo takes back.
  const isDone = insert
    ? document.execCommand("insertText", false, insert)
    : document.execCommand("delete");
  if (!isDone) {
    area.setRangeText(insert, from, to, "end");
    area.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }
};

/** The one box for writing: it starts a chat, or writes back in a thread. */
export function Composer({
  box,
  label,
  raised,
  onSent,
  ref,
}: {
  box: string;
  label: string;
  /** On a card the box is set in; on the page it is raised. */
  raised: boolean;
  onSent?: (message: Message) => void;
  ref?: Ref<ComposerHandle>;
}) {
  const desk = useDesk();
  const { drafts, me } = useDeskState();
  const draft = drafts[box] ?? EMPTY_DRAFT;
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }), []);
  useEffect(() => {
    const element = area.current;
    // React's own onBeforeInput is another event, which does not say what the input is.
    element?.addEventListener("beforeinput", goOnWithList);
    return () => element?.removeEventListener("beforeinput", goOnWithList);
  }, []);

  const waiting = draft.files.some((file) => file.state === "sending");
  const failed = draft.files.some((file) => file.state === "failed");
  const empty = !draft.text.trim() && draft.files.length === 0;
  const ready = !waiting && !failed && !empty && !draft.sending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const message = await desk.send(box);
    if (message) {
      area.current?.focus();
      onSent?.(message);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="w-full max-w-2xl">
      {draft.replaces && (
        <p className="text-hint text-muted flex items-center justify-between pb-1">
          This takes the place of your stopped message.
          <button type="button" className="quiet" onClick={() => desk.discard(box)}>
            Cancel
          </button>
        </p>
      )}
      {draft.problem && (
        <p role="alert" className="text-hint flex items-center gap-2 pb-2">
          <Icon name="alert" size={18} />
          <span>Not sent. {draft.problem}</span>
        </p>
      )}
      {draft.files.length > 0 && (
        <Attached files={draft.files} onRemove={(key) => desk.detach(box, key)} />
      )}
      <div
        className={cn(
          "border-control rounded-input focus-within:outline-ink flex items-end gap-2 border px-1 focus-within:outline-3 focus-within:outline-offset-1",
          raised ? "bg-card" : "bg-page",
        )}
      >
        <button
          type="button"
          aria-label="Attach files"
          className="icon-button h-12"
          onClick={() => picker.current?.click()}
        >
          <Icon name="plus" />
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={me ? `image/*,${me.accept}` : undefined}
          onChange={(event) => {
            desk.attach(box, event.target.files ?? []);
            event.target.value = "";
            area.current?.focus();
          }}
        />
        <textarea
          ref={area}
          rows={1}
          value={draft.text}
          aria-label={label}
          placeholder={label}
          enterKeyHint="enter"
          maxLength={20_000}
          readOnly={draft.sending}
          className="placeholder:text-muted field-sizing-content max-h-36 min-h-12 min-w-0 flex-1 resize-none bg-transparent py-[0.72rem] outline-none placeholder:opacity-100"
          onChange={(event) => desk.type(box, event.target.value)}
          onKeyDown={sendOnCtrlEnter}
          onPaste={(event) => {
            if (event.clipboardData.files.length > 0) {
              const { files, folders } = filesIn(event.clipboardData);
              event.preventDefault();
              desk.attach(box, files, folders);
            }
          }}
        />
        <button
          type="submit"
          aria-label="Send"
          aria-keyshortcuts="Control+Enter Meta+Enter"
          title="Send (Ctrl+Enter or Cmd+Enter)"
          aria-disabled={!ready}
          className={cn("icon-button h-12", !ready && "text-muted")}
        >
          <Icon name="send" size={22} />
        </button>
      </div>
      <p role="status" className="sr-only">
        {waiting ? "Uploading" : draft.sending ? "Sending" : ""}
      </p>
    </form>
  );
}
