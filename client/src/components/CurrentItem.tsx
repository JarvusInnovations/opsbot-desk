import type { Card, Message, NeedsItem, ThreadLink } from "@opsbot-desk/server/api";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/lib/api.ts";
import type { Desk } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import {
  MAIN_ACTION,
  type PathItem,
  actionOf,
  hasDraft,
  pendingOf,
  titleLook,
} from "@/lib/front.ts";
import { NEEDS_YOU, RETURNS } from "@/lib/needs.ts";
import { rowWords } from "@/lib/open-items.ts";
import { recordKind } from "@/lib/records.ts";
import { ReferencesContext, pullAt, withReferences } from "@/lib/references.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard, LookClosely } from "./ApprovalCard.tsx";
import { AskCard } from "./AskCard.tsx";
import { Icon } from "./Icon.tsx";
import { Chat } from "./NeedsYou.tsx";
import { Drawing } from "./OpenItems.tsx";
import { CurrentRecord } from "./RecordRows.tsx";
import { ThreadLinks } from "./Started.tsx";
import { StepCard } from "./StepCard.tsx";
import { WithChats } from "./ThreadChip.tsx";
import { ViewerOver } from "./Viewer.tsx";

/** What the message of a card brings along: its files, how what it names stands, and other chats. */
type Around =
  | { state: "loading" | "failed"; message: null; links: null }
  | { state: "ready"; message: Message; links: ThreadLink[] | null };

const LOADING: Around = { state: "loading", message: null, links: null };

/** The message a card is on, as its chat has it, asked for again when something of it can have changed. */
function useAround(item: NeedsItem): Around {
  const { referencesHeard } = useDeskState();
  const [around, setAround] = useState<Around>(LOADING);
  const { message, card } = item;
  const { id: thread } = item.thread;
  useEffect(() => {
    let isCurrent = true;
    Promise.all([api.message(thread, message), api.links(thread).catch(() => null)]).then(
      ([found, links]) =>
        isCurrent && setAround({ state: "ready", message: found, links: links?.links ?? null }),
      () =>
        isCurrent &&
        // What is there stays there.
        setAround((was) =>
          was.state === "ready" ? was : { state: "failed", message: null, links: null },
        ),
    );
    return () => {
      isCurrent = false;
    };
    // The last two say that something of it can have changed.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [thread, message, card, referencesHeard]);
  return around;
}

/**
 * Takes back what is held when the page is left, as Undo does. What was held before the page came, from
 * a chat, goes on.
 */
function useUndoneOnLeaving(isHeld: boolean, undo: () => void) {
  const isMine = useRef(false);
  const latest = useRef(undo);
  useEffect(() => {
    latest.current = undo;
    if (!isHeld) {
      isMine.current = true;
    }
  });
  useEffect(
    () => () => {
      if (isMine.current) {
        latest.current();
      }
    },
    [],
  );
}

/** Takes back the answer on a card, if it is still held. */
function undoCard(desk: Desk, card: Card): void {
  if (card.kind === "approval") {
    desk.undoAnswer(card.request.id);
  } else if (card.kind === "ask") {
    desk.undoAsk(card.ask.id);
  } else if (card.kind === "step") {
    desk.undoStep(card.step.id);
  }
}

const KINDS: Partial<Record<Card["kind"], string>> = {
  ask: "A question for you",
  decisions: "For you to confirm",
  step: "Your step",
  approval: "Needs your approval",
};

/** What the current item is, over its title: its kind, and the chat it is in. */
function Kind({
  drawing,
  name,
  children,
}: {
  drawing: ReactNode;
  name: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center gap-2">
      {drawing}
      <p className="section-label shrink-0">{name}</p>
      {children}
    </div>
  );
}

/** A card the page has no parts for: what it is about, why, and what waits on it. */
function OtherCard({ item, now, front }: { item: NeedsItem; now: number; front: ReactNode }) {
  const { card } = item;
  const title = card.kind === "decisions" ? card.decisions.title : rowWords(item, now).text;
  const why = card.kind === "decisions" ? card.decisions.why : "";
  const waits = (card.kind === "decisions" && card.decisions.blocks) || "";
  return (
    <section aria-label={title}>
      <h2 className={titleLook(title)}>
        <WithChats text={title} />
      </h2>
      <LookClosely text={title} />
      {why && (
        <p className="mt-2 [overflow-wrap:anywhere] whitespace-pre-wrap">
          <WithChats text={why} />
        </p>
      )}
      <LookClosely text={why} />
      {waits && (
        <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
          Waiting on this: <WithChats text={waits} />
        </p>
      )}
      <LookClosely text={waits} />
      {card.kind === "decisions" && (
        <p className="text-hint text-muted mt-2">
          {card.decisions.items.length} choices, each to keep or change.
        </p>
      )}
      <div className="mt-4">{front}</div>
    </section>
  );
}

/** The card that is first, with its one main action, which is the same act as on the card. */
function CurrentCard({ item, now }: { item: NeedsItem; now: number }) {
  const desk = useDesk();
  const state = useDeskState();
  const around = useAround(item);
  const inWords = useInWords();
  const { card, thread, message } = item;
  const references = useMemo(
    () => withReferences({}, around.message?.references ?? []),
    [around.message],
  );
  const pending = pendingOf(card, state);
  useUndoneOnLeaving(pending?.state === "held", () => undoCard(desk, card));

  const path = `/chat/${thread.id}?m=${message}&c=${card.id}`;
  // Without its message the page cannot show all that is answered. With words on the card that were not
  // sent, an answer from here would leave them out.
  const canMerge = card.kind === "step" && Boolean(pullAt(card.step.link ?? "", references)?.merge);
  const isWhole = around.state !== "failed" && !hasDraft(card, state);
  const action = isWhole
    ? actionOf(card, state.me?.approvals.on === true, canMerge)
    : ({ does: "open" } as const);
  const press = () => {
    if (action.does === "done" && card.kind === "step") {
      desk.answerStep(card.step, { answer: "done" });
    } else if (action.does === "approve" && card.kind === "approval") {
      desk.answer(card.request, {
        decisions: [{ action: action.action, decision: "approved" }],
      });
    } else if (action.does === "choose" && card.kind === "ask") {
      desk.answerAsk(card.ask, { chosen: [action.number] });
    }
  };
  const isHeld = pending?.state === "held" || pending?.state === "sending";
  const main =
    action.does === "open" ? (
      <Link to={path} state={RETURNS} data-row={card.id} className={MAIN_ACTION}>
        Open it
      </Link>
    ) : (
      <button
        type="button"
        className={MAIN_ACTION}
        // All that is answered is on the page first.
        disabled={around.state === "loading"}
        onClick={press}
      >
        {action.does === "done"
          ? "Done"
          : action.does === "approve"
            ? "Approve"
            : inWords(action.words)}
      </button>
    );
  return (
    <ReferencesContext value={references}>
      <ThreadLinks thread={thread.id} links={around.links}>
        <Kind drawing={<Drawing card={card} now={now} />} name={KINDS[card.kind] ?? "For you"}>
          <Chat thread={thread} className="min-w-0" />
        </Kind>
        {card.kind === "step" ? (
          <StepCard step={card.step} now={now} front={main} />
        ) : card.kind === "ask" ? (
          <AskCard ask={card.ask} now={now} front={main} />
        ) : card.kind === "approval" ? (
          <ApprovalCard
            request={card.request}
            files={around.message?.files ?? []}
            now={now}
            front={main}
          />
        ) : (
          <OtherCard item={item} now={now} front={main} />
        )}
        {(action.does !== "open" || isHeld) && (
          <Link to={path} state={RETURNS} data-row={card.id} className="quiet -mb-2 -ml-3">
            Open its card
          </Link>
        )}
        <ViewerOver messages={around.message ? [around.message] : []} />
      </ThreadLinks>
    </ReferencesContext>
  );
}

function CurrentTask({ one, now }: { one: Extract<PathItem, { record: unknown }>; now: number }) {
  const desk = useDesk();
  const { dones } = useDeskState();
  const { record, sheet, key } = one;
  useUndoneOnLeaving(dones[key]?.state === "held", () => desk.undoDone(record));
  return (
    <>
      <Kind drawing={<Icon name="task" size={16} />} name={recordKind(record.sheet)}>
        {record.thread && <Chat thread={record.thread} className="min-w-0" />}
      </Kind>
      <CurrentRecord record={record} toldAt={sheet.told_at} now={now} />
      <Link to={NEEDS_YOU} state={RETURNS} data-row={key} className="quiet -mb-2 -ml-3">
        See it in the list
      </Link>
    </>
  );
}

/** The first thing on the path, large, with the one main action of the page. */
export function CurrentItem({
  one,
  now,
  isNext,
}: {
  one: PathItem;
  now: number;
  /** Whether it takes the place of one that was there. */
  isNext: boolean;
}) {
  return (
    <div
      data-current={one.key}
      className={cn(
        "border-line bg-card rounded-card border px-4 py-4 md:px-6 md:py-5",
        isNext && "motion-safe:animate-grow",
      )}
    >
      {"item" in one ? (
        <CurrentCard item={one.item} now={now} />
      ) : (
        <CurrentTask one={one} now={now} />
      )}
    </div>
  );
}
