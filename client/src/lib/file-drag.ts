/* Files dragged over the page from outside it, and where they may be dropped. */

/** What was dropped or pasted. A folder comes as a file too, and is named apart. */
export interface Picked {
  files: File[];
  folders: ReadonlySet<File>;
}

/** A part of the page that takes files. */
export interface DropZone {
  element: Pick<Node, "contains">;
  onOver: (isOver: boolean) => void;
  onDrop: (picked: Picked) => void;
}

const carriesFiles = (data: DataTransfer | null): data is DataTransfer =>
  data?.types.includes("Files") ?? false;

/** The files of a drop or of the clipboard. It can only be read while the event is handled. */
export function filesIn(data: DataTransfer): Picked {
  const files: File[] = [];
  const folders = new Set<File>();
  for (const item of data.items) {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (file) {
      files.push(file);
      if (item.webkitGetAsEntry()?.isDirectory) {
        folders.add(file);
      }
    }
  }
  return { files, folders };
}

/**
 * Follows every drag over the page. Files that no zone takes are refused, because the browser would
 * else open one in the place of the app.
 */
export class FileDrags {
  #zones = new Set<DropZone>();
  #over: DropZone | null = null;
  /** What the drag entered last. Leaving anything else is only going on to this. */
  #entered: EventTarget | null = null;
  /** A picture of the page itself, which a browser drags as a file as well. */
  #isOwn = false;
  /** Escape was pressed, which holds until the drag ends. */
  #isCancelled = false;
  #root: Pick<Element, "toggleAttribute"> | null = null;

  /** Starts to follow. Returns what ends it. */
  watch(page: EventTarget, root: Pick<Element, "toggleAttribute">): () => void {
    this.#root = root;
    const stop = new AbortController();
    const on = <E extends Event>(types: string[], handle: (event: E) => void) => {
      for (const type of types) {
        // Before anything in the page, so Escape does not also close the chat.
        page.addEventListener(type, handle as (event: Event) => void, {
          capture: true,
          signal: stop.signal,
        });
      }
    };
    on(["dragstart"], () => {
      this.#isOwn = true;
    });
    on(["dragenter", "dragover"], this.#move);
    on(["dragleave"], (event) => {
      if (event.target === this.#entered) {
        this.#end();
      }
    });
    on(["drop"], this.#drop);
    on(["keydown"], this.#key);
    // No pointer moves during a drag, so one that does says it ended, wherever that was.
    on(["dragend", "pointermove", "pointerdown"], () => {
      this.#isOwn = false;
      this.#end();
    });
    return () => {
      stop.abort();
      this.#end();
      this.#root = null;
    };
  }

  /** Returns what takes the zone away again. */
  add(zone: DropZone): () => void {
    this.#zones.add(zone);
    return () => {
      this.#zones.delete(zone);
      if (this.#over === zone) {
        this.#show(null);
      }
    };
  }

  #zoneAt(target: EventTarget | null): DropZone | null {
    if (this.#isOwn || this.#isCancelled) {
      return null;
    }
    const node = target as Node | null;
    const element = node && "closest" in node ? (node as Element) : node?.parentElement;
    // What is open over the page, a dialog, covers the box that files would go to.
    if (!node || element?.closest("dialog")) {
      return null;
    }
    return [...this.#zones].find((zone) => zone.element.contains(node)) ?? null;
  }

  #show(zone: DropZone | null): void {
    if (zone !== this.#over) {
      this.#over?.onOver(false);
      this.#over = zone;
      zone?.onOver(true);
    }
  }

  #end(): void {
    if (this.#entered) {
      this.#root?.toggleAttribute("data-files-over", false);
    }
    this.#entered = null;
    this.#isCancelled = false;
    this.#show(null);
  }

  #move = (event: DragEvent): void => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    if (!this.#entered) {
      this.#root?.toggleAttribute("data-files-over", true);
    }
    if (event.type === "dragenter" || !this.#entered) {
      this.#entered = event.target;
    }
    const zone = this.#zoneAt(event.target);
    event.dataTransfer.dropEffect = zone ? "copy" : "none";
    this.#show(zone);
  };

  #drop = (event: DragEvent): void => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    const zone = this.#zoneAt(event.target);
    const picked = zone && filesIn(event.dataTransfer);
    this.#end();
    if (picked?.files.length) {
      zone?.onDrop(picked);
    }
  };

  #key = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.#over) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.#isCancelled = true;
      this.#show(null);
    }
  };
}

/** The one for this page. */
export const fileDrags = new FileDrags();
