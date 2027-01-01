import { useEffect } from "react";
import { Navigate, Route, Routes, useMatch, useNavigate } from "react-router";
import { namesOf } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { NEEDS_YOU } from "@/lib/needs.ts";
import { ChatPage } from "@/pages/ChatPage.tsx";

/** What belongs to the page as a whole: its title and badge, and where a notification leads. */
function usePage() {
  const desk = useDesk();
  const state = useDeskState();
  const { me, list } = state;
  const navigate = useNavigate();
  const unread = list?.unread ?? 0;
  const unreadThreads = list?.unread_threads.length;
  const isNeeds = useMatch(NEEDS_YOU) !== null;
  const title = isNeeds ? "Needs you" : namesOf(state)?.title;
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
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      navigator.serviceWorker?.removeEventListener("controllerchange", desk.lookedAt);
      document.removeEventListener("visibilitychange", desk.lookedAt);
      window.removeEventListener("focus", desk.lookedAt);
    };
  }, [desk, navigate]);
}

export default function App() {
  const { refused } = useDeskState();
  usePage();
  if (refused) {
    return (
      <main className="grid h-(--app-height) place-content-center gap-2 p-6 text-center">
        <h1 className="text-lead font-extrabold">You are not let in</h1>
        <p className="text-muted">{refused}</p>
      </main>
    );
  }
  return (
    <Routes>
      <Route path="/chat" element={<ChatPage />} />
      <Route path={NEEDS_YOU} element={<ChatPage />} />
      <Route path="/chat/:threadId" element={<ChatPage />} />
      <Route path="*" element={<Navigate to="/chat" replace />} />
    </Routes>
  );
}
