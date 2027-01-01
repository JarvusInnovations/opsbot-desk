import { useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Composer, type ComposerHandle } from "@/components/Composer.tsx";
import { Icon } from "@/components/Icon.tsx";
import { Nav } from "@/components/Nav.tsx";
import { NeedsPanel, NeedsSection } from "@/components/NeedsYou.tsx";
import { PresenceLine } from "@/components/PresenceLine.tsx";
import { SearchSheet } from "@/components/SearchSheet.tsx";
import { FailedChecks, ThisDesk } from "@/components/ThisDesk.tsx";
import { ThreadPanel } from "@/components/ThreadPanel.tsx";
import { ThreadRow } from "@/components/ThreadRow.tsx";
import { Viewer } from "@/components/Viewer.tsx";
import { MOST_THREADS, NEW_CHAT } from "@/lib/desk.ts";
import { useDesk, useDeskState, useNow } from "@/lib/desk-context.ts";
import { useDrawer } from "@/lib/drawer.ts";
import { NEEDS_YOU, needsYou, useWayBack } from "@/lib/needs.ts";
import { OWED, OwedContext, owedView } from "@/lib/owed.ts";
import { leaveFrame, openedIn, wasOpenedHere, withOpened } from "@/lib/opened.ts";
import { cn } from "@/lib/utils.ts";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.matches("input, textarea, [contenteditable]");

/** The chat screen: every chat, newest first, and the open one beside or over the list. */
export function ChatPage() {
  const desk = useDesk();
  const { me, list, needs: known, owing, sheets, thread: open, connected } = useDeskState();
  const now = useNow();
  const { threadId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { goBack } = useWayBack();
  const needs = known && needsYou(known, now);
  const owed = owing && needsYou(owing, now);
  const isNeeds = location.pathname === NEEDS_YOU;
  const isOwed = location.pathname === OWED;
  /** Whether something is open beside the list, or over it. */
  const isBeside = Boolean(threadId) || isNeeds || isOwed;
  const showAll = useRef<HTMLAnchorElement>(null);
  const showOwed = useRef<HTMLAnchorElement>(null);
  const wasView = useRef({ isNeeds, isOwed });
  const [params, setParams] = useSearchParams();
  const newChat = useRef<ComposerHandle>(null);
  const find = params.get("find");
  const opened = openedIn(params);
  const isViewing = opened !== null;
  const drawer = useDrawer();
  const { isOpen: isDrawerOpen, as: drawerIs, close: closeDrawer } = drawer;
  const { bot, staleMs } = useContext(OwedContext);
  const owedKind = owedView(bot, staleMs);

  const setFind = useCallback(
    (q: string | null, replace: boolean) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (q === null) {
            next.delete("find");
          } else {
            next.set("find", q);
          }
          return next;
        },
        { replace },
      );
    },
    [setParams],
  );

  // Closing goes back to where the tap was, so the phone's Back button does not open it again. An
  // address that was typed has nothing to go back to.
  const close = () => {
    const hasFrame = opened?.kind === "html" || opened?.kind === "page";
    if (wasOpenedHere(location.state)) {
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
    setParams((current) => withOpened(current, { kind: "picture", id }), {
      replace: true,
      state: location.state as unknown,
    });

  // Back on the list, the focus is where the view was opened.
  useLayoutEffect(() => {
    if (!isBeside && document.activeElement === document.body) {
      const from = wasView.current.isNeeds ? showAll : wasView.current.isOwed ? showOwed : null;
      from?.current?.focus({ preventScroll: true });
    }
    wasView.current = { isNeeds, isOwed };
  }, [isNeeds, isOwed, isBeside]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (find !== null || isViewing || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      // The sheet takes its keys itself.
      if (threadId && isDrawerOpen && drawerIs === "sheet") {
        return;
      }
      if (event.key === "/" && !isTyping(event.target)) {
        event.preventDefault();
        setFind("", false);
      } else if (event.key === "Escape" && isBeside) {
        if (threadId && isDrawerOpen) {
          closeDrawer();
        } else {
          goBack();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [find, isViewing, threadId, isBeside, isDrawerOpen, drawerIs, closeDrawer, goBack, setFind]);

  const date = new Date(now).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return (
    // Clipped and not hidden: what is hidden can still be scrolled by a script, and by the browser
    // when something gets the focus. Each part that scrolls is `relative`, so that what is placed in it,
    // such as words for a screen reader only, stays in it and makes nothing around it higher.
    <div className="relative flex h-(--app-height) flex-col overflow-clip">
      <PresenceLine now={now} />
      <div className="relative flex min-h-0 flex-1 lg:grid lg:grid-cols-[27rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            // Under what is open beside it the list keeps its place, but nothing can reach it.
            isBeside ? "max-lg:invisible" : "lg:col-span-2",
          )}
        >
          <main className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))] pt-4">
              <header className="flex items-center justify-between gap-3">
                <div>
                  <p className="section-label">{date}</p>
                  <h1 className="text-lead mt-1 font-extrabold">Chat</h1>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="pill" onClick={() => newChat.current?.focus()}>
                    New chat
                  </button>
                  <button
                    type="button"
                    aria-label="Search"
                    aria-haspopup="dialog"
                    className="icon-button border-control bg-card border"
                    onClick={() => setFind("", false)}
                  >
                    <Icon name="find" size={22} />
                  </button>
                </div>
              </header>
              {!connected && (
                <p role="status" className="text-hint mt-4">
                  Reconnecting. What you see may be behind.
                </p>
              )}
              <FailedChecks checks={me?.checks ?? []} now={now} />
              <NeedsSection
                ref={showAll}
                items={needs}
                sheets={sheets}
                now={now}
                isWholeShown={isNeeds}
              />
              <NeedsSection
                ref={showOwed}
                view={owedKind}
                items={owed}
                now={now}
                isWholeShown={isOwed}
              />
              <section className="mt-6">
                <h2 className="section-label pb-1">Chats</h2>
                {!list && (
                  <p role="status" className="text-muted py-3">
                    Loading
                  </p>
                )}
                {list?.threads.length === 0 && (
                  <p className="text-muted py-3">Nothing here yet. Start the first chat below.</p>
                )}
                <ol>
                  {list?.threads.map((thread) => (
                    <ThreadRow
                      key={thread.id}
                      thread={thread}
                      presence={me?.presence ?? null}
                      bot={bot}
                      now={now}
                    />
                  ))}
                </ol>
                {list?.next &&
                  (list.threads.length < MOST_THREADS ? (
                    <button type="button" className="quiet -ml-3" onClick={() => desk.showMore()}>
                      Show older chats
                    </button>
                  ) : (
                    <p className="text-hint text-muted py-3">Search finds the older ones.</p>
                  ))}
              </section>
              <ThisDesk now={now} />
            </div>
          </main>
          <div className="border-line border-t pt-2 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
            <div
              className={cn(
                "mx-auto flex max-w-2xl flex-col items-center px-[max(1rem,env(safe-area-inset-left))]",
                !isBeside && "md:flex-row md:items-end md:gap-4 md:pb-1",
              )}
            >
              <Composer
                ref={newChat}
                box={NEW_CHAT}
                label="Start a new chat"
                raised
                onSent={(message) =>
                  void navigate(`/chat/${message.thread}`, { state: { write: true } })
                }
              />
              <Nav unread={list?.unread ?? 0} />
            </div>
          </div>
        </div>

        {threadId && <ThreadPanel key={threadId} id={threadId} now={now} drawer={drawer} />}
        {isNeeds && <NeedsPanel key={NEEDS_YOU} items={needs} sheets={sheets} now={now} />}
        {isOwed && <NeedsPanel key={OWED} view={owedKind} items={owed} now={now} />}
        {opened && (
          <Viewer
            // One window for all the pictures of a message.
            key={opened.kind === "picture" ? "picture" : opened.id}
            opened={opened}
            messages={open?.messages ?? []}
            onShow={showPicture}
            onClose={close}
          />
        )}
        {find !== null && (
          <SearchSheet
            key={location.pathname}
            q={find}
            bot={bot}
            now={now}
            onType={(q) => setFind(q, true)}
            onClose={() => setFind(null, true)}
          />
        )}
      </div>
    </div>
  );
}
