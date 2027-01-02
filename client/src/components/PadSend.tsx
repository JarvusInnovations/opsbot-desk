import type { ThreadSummary } from "@opsbot-desk/server/api";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/api.ts";
import { asSent } from "@/lib/choose.ts";
import { MOST_THREADS } from "@/lib/desk.ts";
import { useDeskState } from "@/lib/desk-context.ts";
import { useBot } from "@/lib/line-actions.ts";
import { KIND_WORDS } from "@/lib/outline.ts";
import type { OpenPad, PadState } from "@/lib/pads.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
import { DeleteSheet, SelectBar, ToldBar } from "./PadActions.tsx";

/* Under a pad: the bar of selected lines, and sending them to the bot: which lines go, and where to. */

/** In the bar above a phone's keyboard: sends the line with the cursor. */
export function SendKey({ pad, className }: { pad: OpenPad; className: string }) {
  const bot = useBot();
  return (
    <button
      type="button"
      disabled={pad.toSend().length === 0}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => pad.ask()}
      aria-label={`Send to ${bot}`}
      className={cn(className, "disabled:opacity-40")}
    >
      <Icon name="send" size={22} />
    </button>
  );
}

/** The lines as they go, each as what it is. */
function Going({ lines }: { lines: ReturnType<typeof asSent> }) {
  return (
    <ul
      aria-label="What is sent"
      // The keyboard has to be able to scroll a long one.
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="border-line bg-page rounded-input max-h-[min(11rem,26dvh)] overflow-y-auto overscroll-contain border px-3 py-2 -outline-offset-3"
    >
      {lines.map(({ id, kind, text, depth }) => (
        <li
          key={id}
          className="flex items-start gap-2 py-0.5"
          style={{ paddingLeft: `min(${depth}rem, 40%)` }}
        >
          <span aria-hidden="true" className="grid h-[1.45em] w-4 shrink-0 place-items-center">
            {kind === "bullet" ? (
              <span className="bg-muted size-1.5 rounded-full" />
            ) : (
              <span
                className={cn(
                  "border-control grid size-4 place-items-center rounded-[0.25rem] border-[1.5px]",
                  kind === "done" && "bg-muted border-muted text-card",
                )}
              >
                {kind === "done" && <Icon name="check" size={12} />}
              </span>
            )}
          </span>
          {kind !== "bullet" && <span className="sr-only">{KIND_WORDS[kind]}: </span>}
          <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The chats one can be picked from: more than the list shows, once they are here. */
function useChats(): ThreadSummary[] {
  const { list } = useDeskState();
  const [more, setMore] = useState<ThreadSummary[] | null>(null);
  useEffect(() => {
    let isCurrent = true;
    api.threads(MOST_THREADS).then(
      ({ threads }) => isCurrent && setMore(threads),
      () => {
        // Those of the list are there all the same.
      },
    );
    return () => {
      isCurrent = false;
    };
  }, []);
  return more ?? list?.threads ?? [];
}

/** The last step: what goes, and where to. */
function SendSheet({
  lines,
  onSend,
  onClose,
}: {
  lines: ReturnType<typeof asSent>;
  /** Returns what went wrong, in words. Once it is sent, this is gone. */
  onSend: (thread: string | null) => Promise<string | null>;
  onClose: () => void;
}) {
  const bot = useBot();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const chats = useChats();
  const [words, setWords] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
    first.current?.focus();
  }, []);
  const send = async (thread: string | null) => {
    setIsSending(true);
    setProblem(null);
    const wrong = await onSend(thread);
    setIsSending(false);
    setProblem(wrong);
  };
  const wanted = words.trim().toLowerCase();
  const found = chats.filter(({ title }) => title.toLowerCase().includes(wanted));
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      // The page's own keys do nothing behind this.
      onKeyDown={(event) => event.stopPropagation()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 max-h-[86dvh] w-full max-w-none flex-col overflow-hidden rounded-t-card border p-0 open:flex max-md:top-auto max-md:bottom-0 md:m-auto md:max-h-[min(40rem,86dvh)] md:w-108"
    >
      <div className="flex items-center gap-2 pt-2 pr-2 pl-4">
        <h2 id={id} className="min-w-0 flex-1 font-extrabold">
          Send to {bot}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close, and send nothing"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="grid gap-3 px-4 pb-3">
        <Going lines={lines} />
        <button
          type="button"
          ref={first}
          className="pill border-ink w-full"
          disabled={isSending}
          onClick={() => void send(null)}
        >
          <Icon name="start" />
          {isSending ? "Sending" : "Start a new thread"}
        </button>
        {problem && (
          <p role="alert" className="text-hint flex items-center gap-2 font-semibold">
            <Icon name="alert" size={18} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{problem}</span>
          </p>
        )}
      </div>
      {chats.length > 0 && (
        <section
          aria-label="Or into a thread"
          className="border-line flex min-h-0 flex-1 flex-col border-t pt-3"
        >
          <label className="border-control rounded-input bg-page focus-within:outline-ink mx-4 flex min-h-11 shrink-0 items-center gap-2 border px-3 focus-within:outline-3 focus-within:outline-offset-1">
            <Icon name="find" size={18} />
            <span className="sr-only">Find a thread to send it to</span>
            <input
              type="search"
              value={words}
              placeholder="Or into a thread"
              autoComplete="off"
              className="placeholder:text-muted min-w-0 flex-1 bg-transparent outline-none placeholder:opacity-100 [&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setWords(event.target.value)}
            />
          </label>
          <p
            role="status"
            className={cn("text-hint text-muted px-4", found.length === 0 && "py-3")}
          >
            {found.length === 0 && "No thread is called that."}
          </p>
          <ul className="h-52 min-h-24 overflow-y-auto overscroll-contain px-4 pt-1 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {found.map((chat) => (
              <li key={chat.id} className="border-line border-b">
                <button
                  type="button"
                  disabled={isSending}
                  className="row min-h-11 w-[calc(100%+1.5rem)] grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-x-2.5 text-left disabled:opacity-50"
                  onClick={() => void send(chat.id)}
                >
                  {chat.icon ? (
                    <span aria-hidden="true" className="emoji">
                      {chat.icon}
                    </span>
                  ) : (
                    <Icon name="chat" size={18} className="text-muted" />
                  )}
                  <span className="truncate font-semibold">{chat.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </dialog>
  );
}

/** Under the pad: the bar while lines are selected, what was done, and the sheets that ask. */
export function PadSend({ pad, state }: { pad: OpenPad; state: PadState }) {
  const isCoarse = useCoarsePointer();
  const [sent, setSent] = useState<{ line: number; thread: string } | null>(null);
  const [said, setSaid] = useState("");
  const { choice, asked, deleting, outline } = state;

  /** Back to typing. A phone would put its keyboard up. */
  const goBack = () => {
    const at = outline.lines.find(({ id }) => id === choice?.at);
    pad.choose(null);
    if (!isCoarse) {
      pad.goTo(at && { line: at.id, from: at.text.length, to: at.text.length });
    }
  };
  // Where the person typed, or on a phone at the tag that leads to the chat.
  useEffect(() => {
    if (!sent) {
      return;
    }
    const line = pad.state().outline.lines.find(({ id }) => id === sent.line);
    if (isCoarse || !line) {
      document
        .querySelector<HTMLElement>(`[data-row="${sent.line}"] a[href="/chat/${sent.thread}"]`)
        ?.focus({ preventScroll: true });
    } else {
      const { cursor } = pad.state().outline;
      const end = line.text.length;
      pad.goTo(cursor?.line === line.id ? cursor : { line: line.id, from: end, to: end });
    }
  }, [sent, isCoarse, pad]);

  const send = async (thread: string | null) => {
    setSaid("");
    const line = asked?.ids[0];
    const answer = await pad.send(thread);
    if (answer && "problem" in answer) {
      return answer.problem;
    }
    if (answer && line !== undefined) {
      setSaid(thread ? "Sent." : "Sent in a new thread.");
      setSent({ line, thread: answer.thread });
    }
    return null;
  };
  return (
    <>
      <p role="status" className="sr-only">
        {said}
      </p>
      <ToldBar pad={pad} state={state} />
      {choice && <SelectBar pad={pad} state={state} onBack={goBack} />}
      {deleting && <DeleteSheet pad={pad} state={state} />}
      {asked && (
        <SendSheet
          // Asked again right after it was closed, it opens anew.
          key={asked.key}
          lines={asSent(outline.lines, asked.ids)}
          onSend={send}
          onClose={() => pad.unask(asked.key)}
        />
      )}
    </>
  );
}
