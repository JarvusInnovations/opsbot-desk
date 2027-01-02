import type { Message, ThreadLink, ThreadRecord } from "@opsbot-desk/server/api";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useSearchParams } from "react-router";
import { cardsOf, summaryOf } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import type { Drawer } from "@/lib/drawer.ts";
import { leavingOf, useMenuFocus } from "@/lib/leaving.ts";
import { useLatest } from "@/lib/latest.ts";
import { LIT_MS, LeadContext, LitContext, type Place } from "@/lib/lit.ts";
import { CHATS, useWayBack } from "@/lib/needs.ts";
import { useNewLine } from "@/lib/new-line.ts";
import { openItems } from "@/lib/open-items.ts";
import { RecordsContext, recordKey } from "@/lib/records.ts";
import { NO_REFERENCES, type References, ReferencesContext } from "@/lib/references.ts";
import { NEAR, type Resting, centerIn, hasLeftEnd, restingOf } from "@/lib/scroll.ts";
import { cn } from "@/lib/utils.ts";
import { WorksContext, worksOn } from "@/lib/work.ts";
import { ArchivedLine, Leaving, NotMoved, ThreadMenu } from "./Archive.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { DropTarget } from "./DropTarget.tsx";
import { Guard } from "./Guard.tsx";
import { Icon } from "./Icon.tsx";
import { MessageView } from "./MessageView.tsx";
import { OpenItemsControl, OpenItemsPanel, OpenItemsSheet } from "./OpenItems.tsx";
import { StartedLine, ThreadLinks } from "./Started.tsx";
import { ThreadName } from "./ThreadName.tsx";
import { ToLatest } from "./ToLatest.tsx";

const NO_RECORDS: ThreadRecord[] = [];
/** How long it is said that a card was not found. */
const LOST_MS = 8000;

/** What every card and link of the conversation can look up. */
function Around({
  thread,
  records,
  links,
  references,
  lit,
  messages,
  onLead,
  children,
}: {
  thread: string;
  records: ThreadRecord[];
  links: ThreadLink[] | null;
  references: References;
  lit: string | null;
  messages: Message[] | undefined;
  onLead: (place: Place) => void;
  children: ReactNode;
}) {
  const known = useMemo(
    () => ({ thread, records: new Map(records.map((record) => [recordKey(record), record])) }),
    [thread, records],
  );
  const works = useMemo(() => worksOn(cardsOf(messages ?? [])), [messages]);
  // The same one each time, so the cards are not all drawn again with the page around them.
  const latest = useRef(onLead);
  useLayoutEffect(() => {
    latest.current = onLead;
  });
  const lead = useCallback((place: Place) => latest.current(place), []);
  return (
    <ReferencesContext value={references}>
      <WorksContext value={works}>
        <LeadContext value={lead}>
          <RecordsContext value={known}>
            <ThreadLinks thread={thread} links={links}>
              <LitContext value={lit}>{children}</LitContext>
            </ThreadLinks>
          </RecordsContext>
        </LeadContext>
      </WorksContext>
    </ReferencesContext>
  );
}

/** Whether the message, or an answer on a card of it, has a line that what the bot is doing can change. */
const isOnItsWay = ({ stage, cards }: Message, answered: boolean) =>
  (stage && !answered) ||
  cards.some(
    (card) =>
      (card.kind === "ask" && card.ask.answer?.stage) ||
      (card.kind === "decisions" && card.decisions.answer?.stage) ||
      (card.kind === "step" && card.step.answers.at(-1)?.stage) ||
      (card.kind === "approval" && card.request.answer?.stage) ||
      (card.kind === "owed" && card.owed.nudged?.stage) ||
      (card.kind === "done" && card.done.answer?.stage),
  );

/** Stands above the first message that was unread when the thread was opened or come back to. */
function NewLine({ ref, count }: { ref: Ref<HTMLLIElement>; count: number }) {
  return (
    <li ref={ref}>
      <div
        role="separator"
        aria-label={count > 1 ? `${count} new messages` : "New message"}
        className="text-label text-new after:bg-new flex items-center gap-3 font-bold after:h-px after:flex-1"
      >
        {count > 1 ? `${count} new` : "New"}
      </div>
    </li>
  );
}

/** One conversation: its title, what was said, and the box to write back. */
export function ThreadPanel({ id, now, drawer }: { id: string; now: number; drawer: Drawer }) {
  const desk = useDesk();
  const state = useDeskState();
  const { thread, list, me } = state;
  const [params, setParams] = useSearchParams();
  const { state: arrival } = useLocation() as { state: { write?: boolean } | null };
  const { onBack } = useWayBack();
  /** A message that the row of a record led to. It is marked as a card that a row led to is. */
  const wantedAt = params.get("at");
  const wanted = params.get("m") ?? wantedAt;
  /** A card of that message, where what needs the person led here. */
  const wantedCard = params.get("c");
  const isRow = wantedCard !== null || wantedAt !== null;
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  /** Whether the end is in view. New messages keep it there, and never pull the reader down. */
  const atEnd = useRef(true);
  /** Where the last render or scroll left the conversation. */
  const resting = useRef<Resting | null>(null);
  const { line, held, release, settle, wasOwn, remember, comeBack } = useNewLine(
    id,
    scroller,
    atEnd,
  );

  useEffect(() => {
    desk.open(id);
    atEnd.current = true;
    resting.current = null;
    return () => desk.leave();
  }, [desk, id]);

  const open = thread?.id === id ? thread : null;
  const messages = open?.messages;
  const isAway = open?.away ?? false;
  const returns = open?.returns ?? 0;
  /** Whether the address says where to be. What is new since the person came back goes before it. */
  const isLed = Boolean(wanted) && returns === 0;
  const isThere = Boolean(wanted && messages?.some((message) => message.id === wanted));

  useEffect(() => {
    if (wanted && !isRow && open?.state === "ready" && !isThere && open.earlier) {
      void desk.loadEarlier(wanted);
    }
  }, [desk, wanted, isRow, open?.state, open?.earlier, isThere]);

  /** From when a row or a card is followed until it is there, or known not to be. */
  const isLeading = useRef(false);
  const latest = useLatest({
    scrollerRef: scroller,
    lineRef: line,
    atEndRef: atEnd,
    thread: open,
    isOnTheWay: () =>
      isLeading.current || Boolean(wanted && (isRow || (!isThere && open?.earlier))),
  });

  const unread = open?.unread;
  const isLineThere = messages?.some((message) => message.id === unread?.first);
  useEffect(() => {
    if (unread && !isLed && !isLineThere && open?.earlier && held.current) {
      void desk.loadEarlier(unread.first);
    }
  }, [desk, isLed, unread, open?.earlier, isLineThere, held]);

  useLayoutEffect(() => {
    if (isThere) {
      release();
      atEnd.current = false;
      centerIn(scroller.current, document.querySelector<HTMLElement>(`#m-${wanted}`));
    }
  }, [isThere, wanted, release]);

  const items = open?.items ? openItems(open.items, open.references, now) : null;
  const isPanel = drawer.isOpen && drawer.as === "panel";
  const isSheet = drawer.isOpen && drawer.as === "sheet";
  const control = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const wasOpen = useRef(drawer.isOpen);
  /** Where a row of the drawer led, or one of what needs the person in all chats. */
  const [led, setLed] = useState<Place | null>(null);

  const isLost = Boolean(led && !messages?.some((message) => message.id === led.message));

  // What had the focus in the drawer is gone with it.
  useLayoutEffect(() => {
    if (wasOpen.current && !drawer.isOpen && document.activeElement === document.body) {
      control.current?.focus({ preventScroll: true });
    }
    wasOpen.current = drawer.isOpen;
  }, [drawer.isOpen]);

  // Once the sheet is gone, because nothing under it can have the focus.
  useLayoutEffect(() => {
    if (led && !isSheet) {
      isLeading.current = false;
    }
    const place =
      led &&
      !isSheet &&
      document.querySelector<HTMLElement>(led.card ? `#c-${led.card.id}` : `#m-${led.message}`);
    if (place) {
      atEnd.current = false;
      centerIn(scroller.current, place);
      place.focus({ preventScroll: true });
    }
  }, [led, isSheet]);
  useEffect(() => {
    if (led && !isSheet) {
      const timer = setTimeout(() => setLed(null), isLost ? LOST_MS : LIT_MS);
      return () => clearTimeout(timer);
    }
  }, [led, isSheet, isLost]);

  const lead = async (item: Place) => {
    // The line above what is new would else be put back in its place, and take the card away.
    release();
    latest.stop();
    isLeading.current = true;
    setLed(null);
    if (isSheet) {
      drawer.close();
    }
    if (!messages?.some((message) => message.id === item.message)) {
      await desk.loadEarlier(item.message);
    }
    setLed(item);
  };

  useLayoutEffect(() => {
    if (isAway) {
      remember();
    }
  }, [isAway, remember]);
  useLayoutEffect(() => {
    if (returns > 0) {
      comeBack();
    }
  }, [returns, comeBack]);

  // After every render: a new message and a longer step both move the end.
  useLayoutEffect(() => {
    if (isLed) {
      release();
    } else {
      settle(messages ?? []);
    }
    const box = scroller.current;
    // Out of sight it stays. Where to go is known once the person is back.
    if (box && atEnd.current && !isAway) {
      // A scroll is heard a moment after it, and a render in between must not undo it.
      if (hasLeftEnd(resting.current, restingOf(box))) {
        atEnd.current = false;
      } else {
        box.scrollTop = box.scrollHeight;
      }
    }
    resting.current = box && restingOf(box);
    latest.see();
  });

  /** Something the person does in the conversation. From then on nothing else moves it. */
  const take = () => {
    release();
    latest.stop();
  };

  // Someone who just started this chat goes on writing in it.
  const ready = open?.state === "ready";
  useEffect(() => {
    if (ready && arrival?.write) {
      composer.current?.focus();
    }
  }, [ready, arrival]);

  const follow = useEffectEvent((message: string, card: string | null) => {
    void lead({ message, ...(card && { card: { id: card } }) });
    // It leads there once. A reload then opens the chat as any other.
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("m");
        next.delete("c");
        next.delete("at");
        return next;
      },
      { replace: true, state: arrival },
    );
  });
  useEffect(() => {
    if (ready && wanted && isRow) {
      // As a tap on a row of the drawer would, and not as a part of this render.
      queueMicrotask(() => follow(wanted, wantedCard));
    }
  }, [ready, wanted, wantedCard, isRow]);

  const bot = me?.bot ?? "Assistant";
  const presence = me?.presence ?? null;
  const linked = open?.records.filter(
    (record) =>
      record.link?.thread === id &&
      // One that a note is being written on stays until that is sent.
      (record.stands !== "gone" || state.notes[recordKey(record)]?.done),
  );
  const names = thread?.id === id ? summaryOf(state) : null;
  const archiving = state.archiving[id];
  const leaving = leavingOf(archiving);
  const more = useMenuFocus(archiving, "header");
  const [problem, setProblem] = useState<string | null>(null);
  const moveBack = async () => {
    setProblem(await desk.unarchive(id));
    // The button that was pressed is gone.
    if (document.activeElement === document.body) {
      more.current?.focus({ preventScroll: true });
    }
  };
  const byId = new Map(messages?.map((message) => [message.id, message]));
  const answered = new Set(messages?.flatMap((message) => message.answers));
  return (
    <section
      aria-label={names?.title ?? "Conversation"}
      className={cn(
        "bg-card lg:border-control motion-safe:animate-panel absolute inset-0 z-10 flex flex-col lg:relative lg:z-auto lg:border-l",
        isPanel && "pr-92",
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-2 lg:px-8">
        <Link
          to={CHATS}
          onClick={onBack}
          className="min-h-tap text-hint -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
        >
          <Icon name="back" />
          Back
        </Link>
        <span className="flex items-center gap-2">
          <span className="bg-soft text-hint rounded-full px-3 py-1 font-semibold">Unfiled</span>
          <OpenItemsControl
            ref={control}
            items={items}
            drawer={drawer}
            onPress={() => {
              setLed(null);
              if (drawer.isOpen) {
                drawer.close();
              } else {
                flushSync(drawer.open);
                panel.current?.focus({ preventScroll: true });
              }
            }}
          />
          {names && !leaving && (
            <ThreadMenu
              ref={more}
              thread={names}
              from="header"
              bot={bot}
              now={now}
              className="-mr-2"
              onProblem={setProblem}
            />
          )}
        </span>
        {names ? (
          <>
            <ThreadName id={id} names={names} threads={list?.threads ?? []} bot={bot} />
            {names.started_by === "bot" && (
              <ThreadLinks thread={id} links={open?.links ?? null}>
                <StartedLine from={names.from} bot={bot} />
              </ThreadLinks>
            )}
            {/* On a card it is said there. */}
            {leaving && leaving.from !== "card" && (
              <Leaving thread={names} pending={leaving} at="header" />
            )}
            {names.archived && (
              <ArchivedLine
                archived={names.archived}
                bot={bot}
                now={now}
                onBack={() => void moveBack()}
              />
            )}
            <NotMoved problem={archiving?.problem ?? problem} />
          </>
        ) : (
          <h2 className="text-lead w-full font-extrabold">
            {open?.state === "missing" ? "No such thread" : "Thread"}
          </h2>
        )}
      </header>
      {isPanel && (
        <OpenItemsPanel
          ref={panel}
          items={items}
          records={linked}
          now={now}
          onLead={(item) => void lead(item)}
          onClose={drawer.close}
        />
      )}
      {isSheet && (
        <OpenItemsSheet
          items={items}
          records={linked}
          now={now}
          onLead={(item) => void lead(item)}
          onClose={drawer.close}
        />
      )}
      {isLost && (
        <p role="alert" className="text-hint px-[max(1rem,env(safe-area-inset-left))] lg:px-8">
          The messages up to that one did not load. Try again.
        </p>
      )}

      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] py-4 lg:px-8"
        onWheel={take}
        onPointerDown={take}
        onKeyDown={take}
        onScrollEnd={latest.arrive}
        onScroll={({ currentTarget: box }) => {
          resting.current = restingOf(box);
          if (!wasOwn()) {
            atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR;
          }
          if (isAway) {
            remember();
          }
          latest.see();
        }}
      >
        {(!open || open.state === "loading") && (
          <p role="status" className="text-hint text-muted">
            Opening
          </p>
        )}
        {open?.state === "missing" && <p>This thread is not on the Desk. The link may be old.</p>}
        {open?.state === "failed" && (
          <div role="alert">
            <p>The thread did not load.</p>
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
        <Around
          thread={id}
          records={open?.records ?? NO_RECORDS}
          links={open?.links ?? null}
          references={open?.references ?? NO_REFERENCES}
          lit={led?.card?.id ?? null}
          messages={messages}
          onLead={(place) => void lead(place)}
        >
          <Guard
            key={id}
            instead={<p role="alert">The messages of this thread cannot be shown.</p>}
          >
            <ol
              aria-label="Conversation"
              className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4"
            >
              {messages?.map((message) => (
                <Guard
                  key={message.id}
                  instead={<li className="text-hint text-muted">This message cannot be shown.</li>}
                >
                  {message.id === unread?.first && <NewLine ref={line} count={unread.count} />}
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
                    found={message.id === wanted && !isRow}
                    lit={led?.card === undefined && message.id === led?.message}
                  />
                </Guard>
              ))}
            </ol>
          </Guard>
        </Around>
      </div>

      {open?.state === "ready" && (
        <ToLatest
          isShown={latest.isShown}
          count={latest.count}
          onGo={(isKey) => {
            release();
            const message = latest.go();
            if (isKey && message) {
              document.querySelector<HTMLElement>(`#m-${message}`)?.focus({ preventScroll: true });
            }
          }}
        />
      )}
      {open?.state === "ready" && (
        <div
          className="px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:px-8"
          // The keyboard of a phone takes half the conversation. Whoever had its end in view keeps it.
          onFocus={() => {
            if (atEnd.current) {
              release();
            }
          }}
        >
          <Composer
            ref={composer}
            box={id}
            label="Write back"
            raised={false}
            onSent={() => {
              release();
              atEnd.current = true;
            }}
          />
        </div>
      )}
      {open?.state === "ready" && <DropTarget box={id} composer={composer} />}
    </section>
  );
}
