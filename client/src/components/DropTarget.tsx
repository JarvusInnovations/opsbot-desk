import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { useDesk } from "@/lib/desk-context.ts";
import { type Picked, fileDrags } from "@/lib/file-drag.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import type { ComposerHandle } from "./Composer.tsx";
import { Icon } from "./Icon.tsx";

const WORDS = "Drop to attach";

/** What lies over a chat while files are dragged over it. */
export function DropLayer({ isOver }: { isOver: boolean }) {
  return (
    <>
      {/* Always there, because only a change in what is there is read out. */}
      <p role="status" className="sr-only">
        {isOver ? WORDS : ""}
      </p>
      {isOver && (
        <div aria-hidden="true" className="bg-card/85 absolute inset-0 z-20 grid p-1">
          <p className="border-ink rounded-input flex items-center justify-center gap-2 border-2 border-dashed font-semibold">
            <Icon name="file" />
            {WORDS}
          </p>
        </div>
      )}
    </>
  );
}

/** Lets files be dropped on the element it is in, as if they were picked in that chat's box. */
export function DropTarget({
  box,
  composer,
}: {
  box: string;
  composer: RefObject<ComposerHandle | null>;
}) {
  const desk = useDesk();
  const isCoarse = useCoarsePointer();
  const [isOver, setIsOver] = useState(false);
  const mark = useRef<HTMLSpanElement>(null);
  const take = useEffectEvent(({ files, folders }: Picked) => {
    desk.attach(box, files, folders);
    // With a finger it would open the keyboard.
    if (!isCoarse) {
      composer.current?.focus();
    }
  });
  useEffect(() => {
    const element = mark.current?.parentElement;
    return element
      ? fileDrags.add({ element, onOver: setIsOver, onDrop: (picked) => take(picked) })
      : undefined;
  }, []);
  return (
    <>
      <span ref={mark} hidden />
      <DropLayer isOver={isOver} />
    </>
  );
}
