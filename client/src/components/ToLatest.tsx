import { Icon } from "./Icon.tsx";

const MOST = 9;

/**
 * Floats over the end of the conversation, from a place without height before the box to write in, so
 * that it moves nothing.
 */
export function ToLatest({
  isShown,
  count,
  onGo,
}: {
  isShown: boolean;
  count: number;
  /** Whether it was a key. The focus then goes along, because the button will be gone. */
  onGo: (isKey: boolean) => void;
}) {
  if (!isShown) {
    return null;
  }
  const news = count > 0 ? `, ${count} new ${count === 1 ? "message" : "messages"}` : "";
  return (
    <div className="relative mx-[max(1rem,env(safe-area-inset-left))] max-w-2xl lg:mx-8">
      <button
        type="button"
        aria-label={`Jump to latest${news}`}
        className="icon-button border-control bg-card absolute right-0 bottom-0 border"
        // The focus stays where it is, so a tap neither opens the keyboard of a phone nor closes it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => onGo(event.detail === 0)}
      >
        <Icon name="down" />
        {count > 0 && (
          <span className="bg-ink text-page text-label absolute -top-2.5 min-w-[1.35rem] rounded-full px-1.5 text-center leading-[1.35rem] font-bold">
            {count > MOST ? `${MOST}+` : count}
          </span>
        )}
      </button>
    </div>
  );
}
