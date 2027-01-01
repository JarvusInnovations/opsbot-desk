import type { Message } from "@opsbot-desk/server/api";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { NO_REFERENCES, ReferencesContext } from "@/lib/references.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { Guard } from "./Guard.tsx";
import { Icon } from "./Icon.tsx";
import { MessageView } from "./MessageView.tsx";

const NEAR = 80;

/** Whether the message, or an answer on a card of it, has a line that what the bot is doing can change. */
const isOnItsWay = ({ stage, cards }: Message, answered: boolean) =>
  (stage && !answered) ||
  cards.some(
    (card) =>
      (card.kind === "ask" && card.ask.answer?.stage) ||
      (card.kind === "approval" && card.request.answer?.stage),
  );

/** One conversation: its title, what was said, and the box to write back. */
export function ThreadPanel({ id, now }: { id: string; now: number }) {
  const desk = useDesk();
  const { thread, list, me } = useDeskState();
  const [params] = useSearchParams();
  const { state: arrival } = useLocation() as { state: { write?: boolean } | null };
  const wanted = params.get("m");
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  /** Whether the end is in view. New messages keep it there, and never pull the reader down. */
  const atEnd = useRef(true);

  useEffect(() => {
    desk.open(id);
    atEnd.current = true;
    return () => desk.leave();
  }, [desk, id]);

  const open = thread?.id === id ? thread : null;
  const messages = open?.messages;
  const isThere = Boolean(wanted && messages?.some((message) => message.id === wanted));

  useEffect(() => {
    if (wanted && open?.state === "ready" && !isThere && open.earlier) {
      void desk.loadEarlier(wanted);
    }
  }, [desk, wanted, open?.state, open?.earlier, isThere]);

  useLayoutEffect(() => {
    if (isThere) {
      atEnd.current = false;
      document.querySelector(`#m-${wanted}`)?.scrollIntoView({ block: "center" });
    }
  }, [isThere, wanted]);

  // After every render: a new message and a longer step both move the end.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && atEnd.current) {
      box.scrollTop = box.scrollHeight;
    }
  });

  // Someone who just started this chat goes on writing in it.
  const ready = open?.state === "ready";
  useEffect(() => {
    if (ready && arrival?.write) {
      composer.current?.focus();
    }
  }, [ready, arrival]);

  const bot = me?.bot ?? "Assistant";
  const presence = me?.presence ?? null;
  const title = list?.threads.find((row) => row.id === id)?.title;
  const byId = new Map(messages?.map((message) => [message.id, message]));
  const answered = new Set(messages?.flatMap((message) => message.answers));
  return (
    <section
      aria-label={title ?? "Conversation"}
      className="bg-card lg:border-control motion-safe:animate-panel absolute inset-0 z-10 flex flex-col lg:static lg:border-l"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-2 lg:px-8">
        <Link
          to="/chat"
          className="min-h-tap text-hint -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
        >
          <Icon name="back" />
          Back
        </Link>
        <span className="bg-soft text-hint rounded-full px-3 py-1 font-semibold">Unfiled</span>
        <h2 className="text-lead line-clamp-2 w-full font-extrabold [overflow-wrap:anywhere]">
          {title ?? (open?.state === "missing" ? "No such chat" : "Chat")}
        </h2>
      </header>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] py-4 lg:px-8"
        onScroll={({ currentTarget: box }) => {
          atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR;
        }}
      >
        {(!open || open.state === "loading") && (
          <p role="status" className="text-hint text-muted">
            Opening
          </p>
        )}
        {open?.state === "missing" && <p>This chat is not on the Desk. The link may be old.</p>}
        {open?.state === "failed" && (
          <div role="alert">
            <p>The chat did not load.</p>
            <button type="button" className="pill mt-2" onClick={() => desk.open(id)}>
              Try again
            </button>
          </div>
        )}
        {open?.earlier && (
          <button type="button" className="quiet -ml-3" onClick={() => void desk.loadEarlier()}>
            Show earlier messages
          </button>
        )}
        <ReferencesContext value={open?.references ?? NO_REFERENCES}>
          <Guard key={id} instead={<p role="alert">The messages of this chat cannot be shown.</p>}>
            <ol
              aria-label="Conversation"
              className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4"
            >
              {messages?.map((message) => (
                <Guard
                  key={message.id}
                  instead={<li className="text-hint text-muted">This message cannot be shown.</li>}
                >
                  <MessageView
                    message={message}
                    fixable={
                      message.run?.state === "stopped"
                        ? (message.answers
                            .map((asked) => byId.get(asked))
                            .find((asked) => asked?.author === "person" && !asked.replaced_by) ??
                          null)
                        : null
                    }
                    resent={
                      message.answers.length > 0 &&
                      message.answers.every((asked) => byId.get(asked)?.replaced_by)
                    }
                    answered={answered.has(message.id)}
                    presence={isOnItsWay(message, answered.has(message.id)) ? presence : null}
                    bot={bot}
                    now={now}
                    found={message.id === wanted}
                  />
                </Guard>
              ))}
            </ol>
          </Guard>
        </ReferencesContext>
      </div>

      {open?.state === "ready" && (
        <div className="px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:px-8">
          <Composer
            ref={composer}
            box={id}
            label="Write back"
            raised={false}
            onSent={() => {
              atEnd.current = true;
            }}
          />
        </div>
      )}
    </section>
  );
}
