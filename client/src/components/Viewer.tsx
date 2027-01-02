import type { Attachment, Message } from "@opsbot-desk/server/api";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { fileUrl, pageUrl, viewUrl } from "@/lib/api.ts";
import { type Opened, leaveFrame, openedIn, wasOpenedHere, withOpened } from "@/lib/opened.ts";
import { cn } from "@/lib/utils.ts";
import { FileSheet } from "./FileSheet.tsx";
import { Icon } from "./Icon.tsx";

/** The same words as in the server's policy for a view, which holds without this as well. */
const SANDBOX = "allow-scripts allow-forms allow-popups allow-modals allow-downloads";

/** The window over the chat: a name, what can be done with it, and a way out. */
function Shell({
  name,
  kind,
  controls,
  onClose,
  onKeyDown,
  className,
  children,
}: {
  name: string;
  /** What closes: "Close picture". */
  kind: string;
  controls: ReactNode;
  onClose: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="viewed"
      onClose={onClose}
      onKeyDown={onKeyDown}
      onClick={({ target }) => {
        // Beside the window, or on what is marked as beside the picture.
        if (
          target === dialog.current ||
          (target instanceof HTMLElement && "beside" in target.dataset)
        ) {
          dialog.current?.close();
        }
      }}
      className={cn(
        "bg-page text-ink backdrop:bg-veil fixed m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden p-0 open:flex",
        className,
      )}
    >
      <header className="border-line bg-card flex items-center gap-1 border-b pt-[calc(0.25rem+env(safe-area-inset-top))] pr-[max(0.5rem,env(safe-area-inset-right))] pb-1 pl-[max(1rem,env(safe-area-inset-left))]">
        <h2 id="viewed" className="min-w-0 flex-1 truncate font-semibold">
          {name}
        </h2>
        {controls}
        <button
          type="button"
          className="icon-button"
          aria-label={`Close ${kind}`}
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}

function Download({ id, name }: { id: string; name: string }) {
  return (
    <a
      href={fileUrl(id)}
      download={name}
      aria-label="Download"
      title="Download"
      className="icon-button"
    >
      <Icon name="save" />
    </a>
  );
}

/** Where on a picture a tap fell, as a share of its width and height. */
interface Spot {
  x: number;
  y: number;
}

/** One picture, fitted to the room there is. A tap brings that spot closer, and another goes back. */
function Picture({ id, name }: { id: string; name: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [spot, setSpot] = useState<Spot>({ x: 0.5, y: 0.5 });
  const [state, setState] = useState<"coming" | "there" | "failed">("coming");

  useLayoutEffect(() => {
    const box = stage.current;
    if (box && width !== null) {
      box.scrollTo(
        box.scrollWidth * spot.x - box.clientWidth / 2,
        box.scrollHeight * spot.y - box.clientHeight / 2,
      );
    }
  }, [width, spot]);

  const zoom = ({ currentTarget, clientX, clientY, detail }: MouseEvent<HTMLButtonElement>) => {
    if (width !== null) {
      setWidth(null);
      return;
    }
    const box = currentTarget.getBoundingClientRect();
    const natural = currentTarget.querySelector("img")?.naturalWidth ?? 0;
    setSpot(
      // A key presses it at no place.
      detail === 0
        ? { x: 0.5, y: 0.5 }
        : { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height },
    );
    setWidth(Math.max(natural / window.devicePixelRatio, box.width * 2.5));
  };

  return (
    <div
      ref={stage}
      data-beside=""
      className="@container-size relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-auto overscroll-contain"
    >
      {state !== "there" && (
        <p
          role={state === "failed" ? "alert" : "status"}
          className="text-hint text-muted pointer-events-none absolute inset-0 grid place-content-center"
        >
          {state === "failed" ? "The picture did not load." : "Opening"}
        </p>
      )}
      <button
        type="button"
        aria-label={width === null ? "Zoom in" : "Zoom out"}
        onClick={zoom}
        className={cn(
          "m-auto -outline-offset-3",
          width === null ? "block cursor-zoom-in!" : "block cursor-zoom-out! justify-self-start",
          state !== "there" && "invisible",
        )}
        style={width === null ? undefined : { width }}
      >
        <img
          src={fileUrl(id)}
          alt={name}
          onLoad={() => setState("there")}
          onError={() => setState("failed")}
          className={width === null ? "block max-h-[100cqh] max-w-[100cqw]" : "w-full max-w-none"}
        />
      </button>
    </div>
  );
}

/** The pictures of a message, one at a time. */
function PictureViewer({
  id,
  pictures,
  onShow,
  onClose,
}: {
  id: string;
  /** Those of the same message, or none while it is not loaded. */
  pictures: Attachment[];
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const at = pictures.findIndex((picture) => picture.id === id);
  const name = pictures[at]?.name ?? "Picture";
  const step = (by: number) => {
    // From the address, which is ahead of what is drawn when two presses come close together.
    const now = openedIn(new URLSearchParams(window.location.search))?.id ?? id;
    const from = pictures.findIndex((picture) => picture.id === now);
    const next = from < 0 ? undefined : pictures[from + by];
    if (next) {
      onShow(next.id);
    }
  };
  const arrow = (label: string, by: number) => {
    const isLast = !pictures[at + by];
    return (
      <button
        type="button"
        aria-label={label}
        // Not disabled, which would take the focus and the arrow keys away with it.
        aria-disabled={isLast}
        className={cn("icon-button", isLast && "opacity-35")}
        onClick={() => step(by)}
      >
        <Icon name="back" className={by > 0 ? "rotate-180" : ""} />
      </button>
    );
  };
  return (
    <Shell
      name={name}
      kind="picture"
      onClose={onClose}
      onKeyDown={({ key }) => {
        if (key === "ArrowLeft") {
          step(-1);
        } else if (key === "ArrowRight") {
          step(1);
        }
      }}
      controls={<Download id={id} name={name} />}
    >
      <Picture key={id} id={id} name={name} />
      {at >= 0 && pictures.length > 1 && (
        <div className="border-line bg-card flex items-center justify-center gap-4 border-t pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
          {arrow("Previous picture", -1)}
          <span role="status" className="text-hint text-muted">
            {at + 1} of {pictures.length}
          </span>
          {arrow("Next picture", 1)}
        </div>
      )}
    </Shell>
  );
}

/**
 * HTML the bot made. It runs apart from the Desk: the server's policy and `sandbox` give it no
 * origin, so nothing in it can read or press anything here.
 */
function FrameViewer({
  name,
  address,
  file,
  onClose,
}: {
  name: string;
  address: string;
  /** The attachment to download, where it is one. */
  file?: string;
  onClose: () => void;
}) {
  const [isThere, setIsThere] = useState(false);
  return (
    <Shell
      name={name}
      kind="page"
      onClose={onClose}
      className="md:border-line md:rounded-card md:m-auto md:h-[94dvh] md:w-[min(90rem,94vw)] md:border"
      controls={
        <>
          {file && <Download id={file} name={name} />}
          <a
            href={address}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open in a new tab"
            title="Open in a new tab"
            className="icon-button"
          >
            <Icon name="out" />
          </a>
        </>
      }
    >
      <div className="relative min-h-0 flex-1">
        {!isThere && (
          <p
            role="status"
            className="text-hint text-muted absolute inset-0 grid place-content-center"
          >
            Opening
          </p>
        )}
        <iframe
          src={address}
          title={name}
          sandbox={SANDBOX}
          referrerPolicy="no-referrer"
          onLoad={() => setIsThere(true)}
          // An empty frame is white in some browsers, whatever the scheme. So it is seen once it has
          // something to show.
          className={cn("block size-full border-0", !isThere && "invisible")}
        />
      </div>
    </Shell>
  );
}

/** Whatever was tapped, by its kind. */
export function Viewer({
  opened: { kind, id },
  messages,
  onShow,
  onClose,
}: {
  opened: Opened;
  /** Of the open chat, as far as it is loaded. What is shown does not wait for them. */
  messages: Message[];
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const files = messages.find((message) => message.files.some((file) => file.id === id))?.files;
  switch (kind) {
    case "picture":
      return (
        <PictureViewer
          id={id}
          pictures={files?.filter((file) => file.image) ?? []}
          onShow={onShow}
          onClose={onClose}
        />
      );
    case "html": {
      const name = files?.find((file) => file.id === id)?.name ?? "Page";
      return <FrameViewer name={name} address={viewUrl(id)} file={id} onClose={onClose} />;
    }
    case "page": {
      const page = messages.find((message) => message.page?.id === id)?.page;
      return <FrameViewer name={page?.title ?? "Page"} address={pageUrl(id)} onClose={onClose} />;
    }
    default:
      return <FileSheet id={id} onClose={onClose} />;
  }
}

/** What the address says is open, over the screen it was opened on. Nothing while it says nothing. */
export function ViewerOver({ messages }: { messages: Message[] }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation() as { state: unknown };
  const navigate = useNavigate();
  const opened = openedIn(params);
  if (!opened) {
    return null;
  }
  // Closing goes back to where the tap was, so the phone's Back button does not open it again. An
  // address that was typed has nothing to go back to.
  const close = () => {
    const hasFrame = opened.kind === "html" || opened.kind === "page";
    if (wasOpenedHere(state)) {
      if (!hasFrame) {
        void navigate(-1);
        return;
      }
      if (leaveFrame()) {
        return;
      }
    }
    setParams((current) => withOpened(current, null), { replace: true });
  };
  /** Another picture of the same message, in the place of this one, so Back still closes. */
  const showPicture = (id: string) =>
    setParams((current) => withOpened(current, { kind: "picture", id }), { replace: true, state });
  return (
    <Viewer
      // One window for all the pictures of a message.
      key={opened.kind === "picture" ? "picture" : opened.id}
      opened={opened}
      messages={messages}
      onShow={showPicture}
      onClose={close}
    />
  );
}
