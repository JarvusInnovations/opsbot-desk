import { useEffect, useMemo } from "react";
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate } from "react-router";
import { TodoList } from "@/components/TodoList.tsx";
import { ARCHIVED } from "@/lib/archive.ts";
import { DAY, TODOS } from "@/lib/days.ts";
import { namesOf } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { fileDrags } from "@/lib/file-drag.ts";
import { NEEDS_YOU } from "@/lib/needs.ts";
import { OWED, OwedContext } from "@/lib/owed.ts";
import { START } from "@/lib/records.ts";
import { ChatPage } from "@/pages/ChatPage.tsx";
import { DayPage } from "@/pages/DayPage.tsx";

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
  const { pathname } = useLocation();
  const view =
    pathname === TODOS
      ? "Open todos"
      : pathname === DAY || pathname.startsWith(`${DAY}/`)
        ? "Day"
        : isNeeds
          ? "Needs you"
          : isOwed
            ? `${me?.bot ?? "Assistant"} owes`
            : isArchive
              ? "Archived"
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

/** The short address of the day screen leads to its own, which the installed app keeps in its window. */
function ToDay() {
  const { pathname, search } = useLocation();
  return <Navigate to={`/chat${pathname}${search}`} replace />;
}

export default function App() {
  const { refused, me } = useDeskState();
  usePage();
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
      <Routes>
        <Route path="/chat" element={<ChatPage />} />
        <Route path={NEEDS_YOU} element={<ChatPage />} />
        <Route path={OWED} element={<ChatPage />} />
        <Route path={ARCHIVED} element={<ChatPage />} />
        <Route path={START} element={<ChatPage />} />
        <Route path={DAY} element={<DayPage />} />
        <Route path={`${DAY}/:day`} element={<DayPage />} />
        <Route path={TODOS} element={<TodoList />} />
        <Route path="/day" element={<ToDay />} />
        <Route path="/day/:day" element={<ToDay />} />
        <Route path="/chat/:threadId" element={<ChatPage />} />
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Routes>
    </OwedContext>
  );
}
