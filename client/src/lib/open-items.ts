import type { AnswerStage, Card, OpenCard, ThreadSummary, Work } from "@opsbot-desk/server/api";
import { isOpen, needsPerson, stepStands } from "@opsbot-desk/server/cards";
import { keyOf, nameOf } from "@opsbot-desk/server/references";
import { count, moment, until } from "./format.ts";
import { isStaleSince, lasting, wakesAt } from "./owed.ts";
import { type References, standing } from "./references.ts";
import { STAGES } from "./stage.ts";
import { workLine } from "./work.ts";

/*
 * What is open in a chat, for its drawer and for the count in its header. When a card is open is
 * said in the server's cards.ts, which both sides use.
 */

/**
 * How far the answer on a card has come, as a count. One with no stage has gone past them all, or is
 * from before they were kept and stays there.
 */
/** One more than the most an answer can come, so that the next one is always further. */
const WHOLE_ANSWER = STAGES.length + 3;
const answerCome = ({ stage }: { stage: AnswerStage }) =>
  1 + (stage ? STAGES.indexOf(stage.name) : STAGES.length);

/**
 * How far a card has come. A step can have several answers, and a check of each. An ask, or decisions, are answered or withdrawn once, and an answer has stages. Of an
 * approval each use, each report and each withdrawal is a step too, and work counts its changes itself.
 */
export function cardCome(card: Card): number {
  if (card.kind === "work") {
    return card.work.rev;
  }
  if (card.kind === "ask" || card.kind === "decisions") {
    const { answer, withdrawn } = card.kind === "ask" ? card.ask : card.decisions;
    return answer ? answerCome(answer) : withdrawn ? 1 : 0;
  }
  if (card.kind === "done") {
    const { answer, withdrawn } = card.done;
    return answer ? answerCome(answer) : withdrawn ? 1 : 0;
  }
  if (card.kind === "step") {
    const { answers, withdrawn, record } = card.step;
    const last = answers.at(-1);
    return (
      Math.max(0, answers.length - 1) * WHOLE_ANSWER +
      (last ? answerCome(last) + (last.check ? 1 : 0) : 0) +
      (withdrawn || record?.closed ? 1 : 0)
    );
  }
  if (card.kind === "owed") {
    const { nudged, state, rev } = card.owed;
    const nudges = nudged ? (nudged.number - 1) * WHOLE_ANSWER + answerCome(nudged) : 0;
    return nudges + rev + (state === "open" ? 0 : 1);
  }
  const answer = card.kind === "approval" ? card.request.answer : null;
  return answer
    ? Object.values(answer.actions).reduce(
        (steps, { used, withdrawn }) =>
          steps + (used ? 1 : 0) + (used?.done ? 1 : 0) + (withdrawn ? 1 : 0),
        answerCome(answer),
      )
    : 0;
}

/** The same items with what these cards know better, such as that they were answered. */
export function withCards<Item extends OpenCard>(items: Item[], cards: Card[]): Item[] {
  const known = new Map(cards.map((card) => [card.id, card]));
  let isSame = true;
  const next = items.map((item) => {
    const card = known.get(item.card.id);
    if (!card || cardCome(card) <= cardCome(item.card)) {
      return item;
    }
    isSame = false;
    return { ...item, card };
  });
  return isSame ? items : next;
}

export interface OpenItems {
  /** What waits for the person. */
  needs: OpenCard[];
  /** What goes on without them. */
  flight: FlightItem[];
}

/** What the bot owes has the workers that are at it in its own row. */
export type FlightItem = OpenCard & { workers?: Work[] };

/** The order of the kinds in the drawer. Decisions to confirm are among the asks. */
const rank = (card: Card): number =>
  card.kind === "decisions"
    ? 0
    : card.kind === "reference" && card.reference.type === "issue"
      ? 6
      : ["ask", "step", "approval", "owed", "work", "reference"].indexOf(card.kind);

/** What is open now, by the page's own clock and by how the references stand as it knows them. */
export function openItems(items: OpenCard[], references: References, now: number): OpenItems {
  const at = new Date(now).toISOString();
  const open = items
    .map((item) => {
      const { card } = item;
      if (card.kind !== "reference") {
        return item;
      }
      const known = references[keyOf(card.reference)];
      return known && known.rev > card.reference.rev
        ? { ...item, card: { ...card, reference: known } }
        : item;
    })
    .filter(({ card }) => isOpen(card, at))
    .toSorted((a, b) => rank(a.card) - rank(b.card) || Date.parse(a.since) - Date.parse(b.since));
  return {
    needs: open.filter(({ card }) => needsPerson(card)),
    flight: withWorkers(open.filter(({ card }) => !needsPerson(card))),
  };
}

/** Puts each worker that is at what the bot owes with that, and takes its own row away. */
function withWorkers(flight: OpenCard[]): FlightItem[] {
  const workers = new Map(
    flight.flatMap(({ card }) => (card.kind === "work" ? [[card.work.id, card.work]] : [])),
  );
  const placed = new Set<string>();
  const items = flight.map((item) => {
    const at =
      item.card.kind === "owed"
        ? item.card.owed.workers.flatMap(({ id }) => workers.get(id) ?? [])
        : [];
    if (at.length === 0) {
      return item;
    }
    for (const { id } of at) {
      placed.add(id);
    }
    return { ...item, workers: at };
  });
  return items.filter(({ card }) => !(card.kind === "work" && placed.has(card.work.id)));
}

/** How many things in a chat need the person, for its row in the list. */
export const needsCount = (needs: ThreadSummary["needs"], now: number): number =>
  needs
    ? needs.asks +
      needs.steps +
      needs.later.filter((from) => Date.parse(from) <= now).length +
      needs.approvals.filter((ends) => Date.parse(ends) > now).length
    : 0;

export const needsWords = (n: number): string =>
  `${count(n, "thing")} need${n === 1 ? "s" : ""} you`;

/** What the control of the drawer says to a screen reader. */
export function controlWords(items: OpenItems | null): string {
  if (!items) {
    return "Open items";
  }
  const needs = items.needs.length;
  const all = needs + items.flight.length;
  return `Open items: ${all || "none"}${needs ? `, ${needsWords(needs)}` : ""}`;
}

export interface RowWords {
  /** What an item is called for short, before its title. Left out where there is nothing else to show. */
  name?: string;
  text: string;
  /** What a screen reader says of it all. */
  words: string;
}

/** One row of the drawer in words: what is seen, and what a screen reader says of it. */
export function rowWords(
  { card, since, workers = [] }: FlightItem,
  now: number,
  staleMs = Number.POSITIVE_INFINITY,
): RowWords {
  const row = (kind: string, text: string, ...more: string[]) => ({
    text,
    words: `${[kind, ...more].join(", ")}: ${text}. Since ${moment(since, now)}`,
  });
  switch (card.kind) {
    case "ask":
      return row("Question", card.ask.text);
    case "decisions":
      return row("To confirm", card.decisions.title, count(card.decisions.items.length, "choice"));
    case "step": {
      const isBack = stepStands(card.step, new Date(now).toISOString()) === "failed";
      return row("Your step", card.step.title, ...(isBack ? ["checked, and not done yet"] : []));
    }
    case "approval": {
      const { actions } = card.request;
      const first = actions[0]?.line ?? card.request.why;
      return row(
        "Approval request",
        actions.length > 1 ? `${count(actions.length, "action")}: ${first}` : first,
      );
    }
    case "owed": {
      const { what, waits_on: waits } = card.owed;
      const wakes = wakesAt(card);
      if (wakes) {
        return { text: what, words: `Scheduled: ${what}. Wakes ${until(wakes, now)}` };
      }
      const isStale = isStaleSince(since, now, staleMs);
      return row(
        "Owed",
        what,
        ...(isStale ? [`still open after ${lasting(now - Date.parse(since))}`] : []),
        ...(waits ? [`waits on ${waits}`] : []),
        ...workers.map((worker) => `${worker.label}, ${workLine(worker, now).words}`),
      );
    }
    case "work": {
      const { words } = workLine(card.work, now);
      return row("Work", card.work.label, words);
    }
    case "reference": {
      const { reference, said } = card;
      const name = nameOf(reference, reference.tag);
      const title = reference.title ?? said?.title;
      const kind = reference.type === "pr" ? "Pull request" : "Issue";
      // The name right before the title, as it is seen.
      const words = [
        `${kind}, ${name}${title ? `: ${title}` : ""}`,
        standing(reference).join(", "),
        `Since ${moment(since, now)}`,
      ].join(". ");
      return title ? { name, text: title, words } : { text: name, words };
    }
    case "done":
      return row("All done", card.done.summary);
    case "started":
      return row("Thread", `thread:${card.thread}`);
    default:
      return row("Link", card.title);
  }
}
