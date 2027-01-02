import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as Pointed,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { runsOf } from "@/lib/code.ts";
import { type Copied, NOT_COPIED, useCopy } from "@/lib/copy.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { Icon } from "./Icon.tsx";
import { WithChats } from "./ThreadChip.tsx";

/*
 * Code wherever somebody wrote it, and the one control that copies it. A mouse or a keyboard brings the
 * control up, and a finger taps the code itself.
 */

/** Whether a finger or a pen made the click. An older browser does not say, so the screen has to. */
const isTap = ({ nativeEvent }: MouseEvent): boolean => {
  const { pointerType } = nativeEvent as PointerEvent;
  return pointerType
    ? pointerType !== "mouse"
    : pointerType === undefined && matchMedia("(hover: none)").matches;
};

/** It lies over the line and takes no room in it. */
function CopyControl({
  label,
  came,
  place,
  onCopy,
  onReach,
}: {
  label: string;
  came: Copied;
  /** Where it stands, when not where its look puts it. */
  place?: CSSProperties | undefined;
  /** A keyboard came to it. */
  onReach?: () => void;
  onCopy: () => Promise<void>;
}) {
  return (
    <>
      <button
        type="button"
        className="copy-code"
        data-came={came ?? undefined}
        aria-label={label}
        title="Copy"
        style={place}
        onFocus={({ target }) => target.matches(":focus-visible") && onReach?.()}
        onClick={() => void onCopy()}
      >
        <Icon name={came === "copied" ? "check" : "copy"} size={14} />
        {came === "copied" && "Copied"}
        {came === "selected" && "Selected"}
      </button>
      <span role="status" className="sr-only select-none">
        {came === "copied" && "Copied"}
        {came === "selected" && NOT_COPIED}
      </span>
    </>
  );
}

/**
 * The place at the end of the line of the code that is pointed at, so that the way to the control is
 * short where the code goes over several lines. Undefined where it is not on one.
 */
function placeOn({ currentTarget, clientX, clientY }: Pointed<HTMLElement>) {
  const origin = currentTarget.parentElement?.getClientRects()[0];
  const line = [...currentTarget.getClientRects()].find(
    ({ left, right, top, bottom }) =>
      clientX >= left && clientX <= right && clientY >= top && clientY <= bottom,
  );
  // The 4px are what the look moves it down by, so that it touches a line of words.
  return origin && line
    ? { left: line.right - origin.left, top: line.top - origin.top - 4 }
    : undefined;
}

/** Code in a line. */
export function InlineCode({ text }: { text: string }) {
  const code = useRef<HTMLElement>(null);
  const [came, copy] = useCopy(text, code);
  const [place, setPlace] = useState<CSSProperties>();
  return (
    <span className="with-copy">
      {/* The button beside it is there for the keyboard and for a screen reader. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions, jsx-a11y/no-noninteractive-element-interactions */}
      <code
        ref={code}
        onPointerEnter={(event) => setPlace(placeOn(event))}
        onClick={(event) => isTap(event) && void copy()}
      >
        {text}
      </code>
      <CopyControl
        label={`Copy: ${text}`}
        came={came}
        place={place}
        onCopy={copy}
        onReach={() => setPlace(undefined)}
      />
    </span>
  );
}

/** Lines of code. What is too wide scrolls by itself, and the keyboard has to be able to do that. */
export function CodeBlock({ text }: { text: string }) {
  const code = useRef<HTMLElement>(null);
  const [came, copy] = useCopy(text, code);
  return (
    <div className="with-copy">
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="sideways" role="group" aria-label="Code" tabIndex={0}>
        <pre>
          {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions, jsx-a11y/no-noninteractive-element-interactions */}
          <code ref={code} onClick={(event) => isTap(event) && void copy()}>
            {text}
          </code>
        </pre>
      </div>
      <CopyControl label="Copy this code" came={came} onCopy={copy} />
    </div>
  );
}

const asTheyAre = (words: string): ReactNode => words;
const withChats = (words: string): ReactNode => <WithChats text={words} />;

/**
 * Words with their code. `rest` draws what is not code. `still` leaves out the control, for what stands
 * in a link, a button or a label, which can hold no other, and for a title in a list.
 */
export function CodeWords({
  text,
  still = false,
  rest = asTheyAre,
}: {
  text: string;
  still?: boolean;
  rest?: (words: string) => ReactNode;
}) {
  const runs = runsOf(text);
  if (!runs.some(({ isCode }) => isCode)) {
    return rest(text);
  }
  // One element around them, or a button or a label that lays out its parts would put each in a place.
  return (
    <span>
      {runs.map((run, i) => {
        // What was written never moves, so a run's place is its identity.
        const key = `${i}-${run.isCode}`;
        if (!run.isCode) {
          return <span key={key}>{rest(run.text)}</span>;
        }
        return still ? <code key={key}>{run.text}</code> : <InlineCode key={key} text={run.text} />;
      })}
    </span>
  );
}

/** What somebody wrote, wherever it is no Markdown: its code, and the chats it names. */
export const Written = ({ text }: { text: string }) => <CodeWords text={text} rest={withChats} />;

/** The same for a place that can hold no link and no button, or is a title in a list. */
export function WrittenStill({ text }: { text: string }) {
  const inWords = useInWords();
  return <CodeWords text={text} still rest={inWords} />;
}
