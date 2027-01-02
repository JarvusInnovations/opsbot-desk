import { useEffect, useMemo } from "react";
import {
  Navigate,
  Route,
  createRoutesFromElements,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useRoutes,
} from "react-router";
import { QuickJump } from "@/components/QuickJump.tsx";
import { TodoList } from "@/components/TodoList.tsx";
import { ARCHIVED } from "@/lib/archive.ts";
import { EVENT_PAD, FRONT, OLD_DAY, TODOS, fromOldDay } from "@/lib/days.ts";
import { namesOf } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { fileDrags } from "@/lib/file-drag.ts";
import { CHATS, NEEDS_YOU } from "@/lib/needs.ts";
import { OWED, OwedContext } from "@/lib/owed.ts";
import { START } from "@/lib/records.ts";
import { ReferencesContext } from "@/lib/references.ts";
import type { RouteHandle } from "@/lib/screens.ts";
import { ChatPage } from "@/pages/ChatPage.tsx";
import { EventPadPage } from "@/pages/EventPadPage.tsx";
import { FrontPage } from "@/pages/FrontPage.tsx";

/** What belongs to the page as a whole: its title and badge, and where a notification leads. */
function usePage() {
  const desk = useDesk();
  const state = useDeskState();
  const { me, list } = state;
  const navigate = useNavigate();
  const unread = list?.unread ?? 0;
  const unreadThreads = list?.unread_threads.length;
  const isNeeds = useMatch(NEEDS_YOU) !== null;
  const isOwed = useMatch(OWED) !== null;
  const isArchive = useMatch(ARCHIVED) !== null;
  const isStart = useMatch(START) !== null;
  const isEvent = useMatch(EVENT_PAD) !== null;
  const { pathname } = useLocation();
  const view =
    pathname === TODOS
      ? "Open todos"
      : pathname === FRONT
        ? "Today"
        : isNeeds
          ? "Needs you"
          : isOwed
            ? `${me?.bot ?? "Assistant"} owes`
            : isArchive
              ? "Archived"
              : isEvent
                ? "Event notes"
                : isStart && "Start a thread";
  const title = view || namesOf(state)?.title;
  const name = me?.name ?? "Desk";

  useEffect(() => {
    document.title = `${unread ? `(${unread}) ` : ""}${title ? `${title} · ` : ""}${name}`;
  }, [unread, title, name]);

  useEffect(() => {
    // Until the list is here, the badge stays as it was. Zero takes it away.
    if (unreadThreads !== undefined) {
      void navigator.setAppBadge?.(unreadThreads).catch(() => {});
    }
  }, [unreadThreads]);

  useEffect(() => fileDrags.watch(window, document.documentElement), []);

  useEffect(() => {
    const onMessage = ({ data }: MessageEvent<{ open?: string; shown?: boolean }>) => {
      if (data.open?.startsWith("/chat/")) {
        void navigate(data.open);
      }
      if (data.shown) {
        desk.lookedAt();
      }
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    // A new version of the worker took over. What was asked of the one before may not be done.
    navigator.serviceWorker?.addEventListener("controllerchange", desk.lookedAt);
    document.addEventListener("visibilitychange", desk.lookedAt);
    window.addEventListener("focus", desk.lookedAt);
    // Back from the browser's own store of pages.
    window.addEventListener("pageshow", desk.lookedAt);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      navigator.serviceWorker?.removeEventListener("controllerchange", desk.lookedAt);
      document.removeEventListener("visibilitychange", desk.lookedAt);
      window.removeEventListener("focus", desk.lookedAt);
      window.removeEventListener("pageshow", desk.lookedAt);
    };
  }, [desk, navigate]);
}

/** The addresses of the days, from when they had a screen of their own, lead to the front page. */
function ToDay() {
  const { day } = useParams();
  const { search } = useLocation();
  return <Navigate to={fromOldDay(day, search)} replace />;
}

/** What the router knows of a screen besides its address. The quick jump finds it by that. */
const says = (handle: RouteHandle) => handle;

const ROUTES = createRoutesFromElements(
  <>
    <Route path={FRONT} element={<FrontPage />} handle={says({ name: "Today", icon: "day" })} />
    <Route
      path={CHATS}
      element={<ChatPage />}
      handle={says({ name: "Chat", icon: "chat", hasSearch: true })}
    />
    <Route
      path={NEEDS_YOU}
      element={<ChatPage />}
      handle={says({ name: "Needs you", icon: "step", hasSearch: true })}
    />
    <Route
      path={OWED}
      element={<ChatPage />}
      handle={says({ name: (bot) => `${bot} owes`, icon: "owed", hasSearch: true })}
    />
    <Route
      path={ARCHIVED}
      element={<ChatPage />}
      handle={says({ name: "Archived", icon: "archive", needs: "archived", hasSearch: true })}
    />
    <Route path={START} element={<ChatPage />} handle={says({ hasSearch: true })} />
    <Route path={OLD_DAY} element={<ToDay />} />
    <Route path={`${OLD_DAY}/:day`} element={<ToDay />} />
    <Route
      path={TODOS}
      element={<TodoList />}
      handle={says({ name: "Open todos", icon: "task", needs: "pads" })}
    />
    <Route path={EVENT_PAD} element={<EventPadPage />} />
    <Route path="/day" element={<ToDay />} />
    <Route path="/day/:day" element={<ToDay />} />
    <Route path="/chat/:threadId" element={<ChatPage />} handle={says({ hasSearch: true })} />
    <Route path="*" element={<Navigate to={FRONT} replace />} />
  </>,
);

export default function App() {
  const { refused, me, references } = useDeskState();
  usePage();
  const screen = useRoutes(ROUTES);
  const bot = me?.bot ?? "Assistant";
  const staleMs = (me?.owed_stale_minutes ?? 120) * 60_000;
  const owing = useMemo(() => ({ bot, staleMs }), [bot, staleMs]);
  if (refused) {
    return (
      <main className="grid h-(--app-height) place-content-center gap-2 p-6 text-center">
        <h1 className="text-lead font-extrabold">You are not let in</h1>
        <p className="text-muted">{refused}</p>
      </main>
    );
  }
  return (
    <OwedContext value={owing}>
      <ReferencesContext value={references}>
        <QuickJump routes={ROUTES} bot={bot}>
          {screen}
        </QuickJump>
      </ReferencesContext>
    </OwedContext>
  );
}
