import type { PointerEvent } from "react";
import { type Outline, cycle, indent, outdent } from "@/lib/outline.ts";
import type { OpenPad } from "@/lib/pads.ts";
import { Icon } from "./Icon.tsx";
import { SendKey } from "./PadSend.tsx";

/** Five of them have room on a narrow phone. */
const KEY = "icon-button w-auto max-w-14 min-w-0 flex-1";

/** A tap that leaves the focus, and with it the keyboard, where it is. */
const keepFocus = (event: PointerEvent | React.MouseEvent) => event.preventDefault();

/** Above a phone's keyboard: what has no key there. */
export function PadKeyBar({ pad }: { pad: OpenPad }) {
  const does = (change: (outline: Outline) => Outline) => ({
    type: "button" as const,
    onPointerDown: keepFocus,
    onMouseDown: keepFocus,
    onClick: () => void pad.edit(change),
  });
  return (
    <div
      role="toolbar"
      aria-label="Line"
      className="border-line bg-card flex items-center gap-1 border-t px-[max(0.5rem,env(safe-area-inset-left))] py-0.5"
    >
      <button {...does(outdent)} aria-label="Unindent" className={KEY}>
        <Icon name="outdent" size={22} />
      </button>
      <button {...does(indent)} aria-label="Indent" className={KEY}>
        <Icon name="indent" size={22} />
      </button>
      <button {...does(cycle)} aria-label="Bullet, todo or done" className={KEY}>
        <Icon name="sent" size={22} />
      </button>
      <SendKey pad={pad} className={KEY} />
      <button
        type="button"
        className="text-hint min-h-tap ml-auto rounded-full px-4 font-semibold"
        aria-label="Done typing"
        onClick={() => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
        }}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
      >
        Close
      </button>
    </div>
  );
}
