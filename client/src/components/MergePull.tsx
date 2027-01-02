import type { Looked, Mergeable, Merged, Reference, YourStep } from "@opsbot-desk/server/api";
import { inTheWay, mergeName } from "@opsbot-desk/server/in-the-way";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { LookClosely } from "./ApprovalCard.tsx";

/** Why there is no button, where GitHub would not merge it. */
const WHY_NOT: Record<Exclude<Mergeable["state"], "ready">, string> = {
  conflicts: "It cannot be merged: it has conflicts with that branch.",
  blocked:
    "It cannot be merged yet: the rules of that branch are not met. That can be a check or a review.",
  behind: "It cannot be merged yet: it has to be brought up to date with that branch first.",
  draft: "It cannot be merged yet: it is a draft.",
  working_out: "GitHub is working out whether it can be merged.",
};

const MAIN =
  "pill bg-ink text-page border-ink [overflow-wrap:anywhere] disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50";
const BOX = "border-ink bg-card rounded-input mt-3 border px-3 py-2";
/** How long a button that took the place of another lets no tap through that was meant for that one. */
const SETTLE_MS = 1000;
/** How soon the page tells the server again what it showed, when that failed or the page is hidden. */
const AGAIN_MS = 3000;

const short = (sha: string) => sha.slice(0, 7);

/** False for a moment after `what` changed, and true from the start where `isSettled`. */
function useSettled(what: string, isSettled: boolean): boolean {
  const [settled, setSettled] = useState(isSettled ? what : null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(what), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [what]);
  return settled === what;
}

/** What the card first shows is what the person saw. Told to the server once, and while it is in sight. */
function useFirstLook(step: YourStep, merge: Mergeable | null): void {
  const desk = useDesk();
  const now = useRef({ step, merge });
  /** Kept until the server has it, or what came after it would count as seen first. */
  const first = useRef<Looked | null>(null);
  useEffect(() => {
    now.current = { step, merge };
  });
  const isNew = merge !== null && step.looked === null;
  useEffect(() => {
    if (!isNew) {
      return undefined;
    }
    const tell = () => {
      const { step: shown, merge: live } = now.current;
      if (live && document.visibilityState === "visible") {
        first.current ??= { head: live.head, base: live.base };
        void desk.lookAtStep(shown, first.current);
      }
    };
    tell();
    const timer = setInterval(tell, AGAIN_MS);
    return () => clearInterval(timer);
  }, [desk, isNew]);
}

/** It is not what the person last saw. They look, and say so, before it can be merged. */
function Changed({ step, merge }: { step: YourStep; merge: Mergeable }) {
  const desk = useDesk();
  const id = useId();
  const { head, base, repo } = merge;
  const isSettled = useSettled(`${head} ${base}`, false);
  const saw = step.looked ?? merge;
  const isPushed = saw.head !== head;
  const isAimed = saw.base !== base;
  const title = [
    isPushed && "New commits since you looked",
    isAimed && `${isPushed ? "and it" : "It"} now goes into ${base}`,
  ].filter(Boolean);
  return (
    <div role="group" aria-labelledby={`${id}-title`} data-merge="changed" className={BOX}>
      <p id={`${id}-title`} role="status" className="font-semibold [overflow-wrap:anywhere]">
        {title.join(", ")}
      </p>
      <div id={`${id}-what`} className="[overflow-wrap:anywhere]">
        {isPushed && (
          <p className="mt-1">
            You saw {short(saw.head)}. Now it is {short(head)}.{" "}
            <a
              href={`https://github.com/${repo}/compare/${saw.head}...${head}`}
              target="_blank"
              rel="noreferrer"
              className="decoration-control hover:decoration-ink underline underline-offset-[0.2em]"
            >
              See what changed
            </a>
          </p>
        )}
        {isAimed && (
          <p className="mt-1">
            It went into {saw.base}. Now it goes into {base}.
          </p>
        )}
      </div>
      <LookClosely text={base} />
      <button
        type="button"
        className="pill mt-3"
        disabled={!isSettled}
        aria-describedby={`${id}-title ${id}-what`}
        onClick={() => void desk.lookAtStep(step, { head, base }, true)}
      >
        I have looked at this
      </button>
    </div>
  );
}

interface Props {
  step: YourStep;
  pull: Reference;
  /** What the person typed so far, which is sent along as with a Done. */
  words: string;
  value: string;
  /** What has to be entered before any Done. */
  missing: string | null;
  onMissing: () => void;
}

/** The button for what the person saw. It names what it merges from GitHub's words, never the bot's. */
function Ready({
  step,
  pull,
  merge,
  words,
  value,
  missing,
  onMissing,
  isFirst,
}: Props & {
  merge: Mergeable;
  /** Whether it stood here from the beginning, and not in the place of another button. */
  isFirst: boolean;
}) {
  const desk = useDesk();
  const isSending = useDeskState().merges[step.id]?.state === "sending";
  const id = useId();
  const isSettled = useSettled(`${merge.head} ${merge.base}`, isFirst);
  const [asks, setAsks] = useState(false);
  const [back, setBack] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const against = inTheWay(pull);
  const isAsking = asks && against.length > 0;
  useEffect(() => {
    if (isAsking) {
      // The box and not its button, or a key pressed twice would merge over what it names.
      box.current?.focus({ preventScroll: true });
    } else if (back) {
      first.current?.focus({ preventScroll: true });
    }
  }, [isAsking, back]);

  const goBack = () => {
    setBack(true);
    setAsks(false);
  };
  const send = (over: string[]) => {
    setAsks(false);
    void desk.mergeStep(step, {
      sha: merge.head,
      base: merge.base,
      ...(over.length > 0 ? { over } : {}),
      ...(words ? { words } : {}),
      ...(value ? { value } : {}),
    });
  };
  const name = `Merge ${mergeName(merge)}`;

  return (
    <div data-merge="ready">
      {isAsking ? (
        <div
          ref={box}
          role="group"
          tabIndex={-1}
          aria-labelledby={`${id}-against`}
          className={BOX}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // Or it would close the drawer beside the chat as well.
              event.stopPropagation();
              goBack();
            }
          }}
        >
          <p id={`${id}-against`} className="font-semibold">
            Merge it all the same?
          </p>
          <ul id={`${id}-list`} className="mt-1 list-disc pl-5">
            {against.map((line) => (
              <li key={line} className="[overflow-wrap:anywhere]">
                {line}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={MAIN}
              aria-describedby={`${id}-list`}
              onClick={() => send(against)}
            >
              {name} all the same
            </button>
            <button type="button" className="quiet" onClick={goBack}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={first}
          type="button"
          className={`${MAIN} mt-3`}
          // Until the server knows what the person saw, it would refuse.
          disabled={isSending || !isSettled || step.looked === null}
          // Not `disabled`, so that it can have the focus and a screen reader says why.
          aria-disabled={missing !== null}
          aria-describedby={`${id}-what`}
          onClick={() => {
            if (missing !== null) {
              onMissing();
            } else if (against.length > 0) {
              setBack(false);
              setAsks(true);
            } else {
              send([]);
            }
          }}
        >
          {isSending ? "Merging…" : name}
        </button>
      )}
      <p id={`${id}-what`} className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
        {missing === null
          ? `A merge commit of ${short(merge.head)}, in your name. It marks the step as done, and cannot be undone here.`
          : `Enter ${missing} first`}
      </p>
      <LookClosely text={`${merge.repo} ${merge.base}`} />
    </div>
  );
}

/**
 * Merges the pull request a step leads to, on the person's tap, and marks the step as done. Nothing
 * is shown where the person gave no token to merge with. When something speaks against it, the first
 * tap only names that, and a second one merges all the same.
 */
export function MergePull(props: Props) {
  const { step, pull } = props;
  const { merge } = pull;
  const pending = useDeskState().merges[step.id];
  useFirstLook(step, merge);
  const isSame =
    merge !== null &&
    (step.looked === null || (step.looked.head === merge.head && step.looked.base === merge.base));
  /** Whether another button stood here since the card was opened. */
  const [wasOther, setWasOther] = useState(false);
  if (merge?.state === "ready" && !isSame && !wasOther) {
    setWasOther(true);
  }
  const shown = (): ReactNode => {
    if (!merge) {
      return null;
    }
    if (merge.state !== "ready") {
      return (
        <div data-merge={merge.state}>
          <p className="text-hint text-muted mt-3 [overflow-wrap:anywhere]">
            {mergeName(merge)}. {WHY_NOT[merge.state]}
          </p>
          <LookClosely text={`${merge.repo} ${merge.base}`} />
        </div>
      );
    }
    return isSame ? (
      // With another commit or branch it starts afresh.
      <Ready key={`${merge.head} ${merge.base}`} {...props} merge={merge} isFirst={!wasOther} />
    ) : (
      <Changed step={step} merge={merge} />
    );
  };
  return (
    <>
      {pending?.state === "failed" && (
        <p role="alert" className="text-hint mt-3 [overflow-wrap:anywhere]">
          <b>
            {pending.isUnclear ? "It is not known whether it was merged." : "It was not merged."}
          </b>{" "}
          {pending.problem}
        </p>
      )}
      {shown()}
    </>
  );
}

/** What the Desk merged with an answer, for whoever looks later. */
export function WhatMerged({ merge, by }: { merge: Merged; by: string }) {
  const { head, commit, over } = merge;
  return (
    <div data-merged-by={by} className="text-hint text-muted mt-2 [overflow-wrap:anywhere]">
      <p>
        {mergeName(merge)}, at {short(head)}
        {commit && `, as ${short(commit)}`}. Tapped as {by}.
      </p>
      {over.length > 0 && <p>Merged although: {over.join("; ")}</p>}
    </div>
  );
}
