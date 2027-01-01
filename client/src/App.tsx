import { useEffect } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { ApprovalsPage } from "@/pages/ApprovalsPage.tsx";
import { ChatPage } from "@/pages/ChatPage.tsx";

/** What belongs to the page as a whole: its title and badge, and where a notification leads. */
function usePage() {
  const desk = useDesk();
  const { me, list, thread } = useDeskState();
  const navigate = useNavigate();
  const unread = list?.unread ?? 0;
  const title = list?.threads.find((row) => row.id === thread?.id)?.title;
  const name = me?.name ?? "Desk";

  useEffect(() => {
    document.title = `${unread ? `(${unread}) ` : ""}${title ? `${title} · ` : ""}${name}`;
    void navigator.setAppBadge?.(unread).catch(() => {});
  }, [unread, title, name]);

  useEffect(() => {
    const onMessage = ({ data }: MessageEvent<{ open?: string }>) => {
      if (data.open?.startsWith("/chat/")) {
        void navigate(data.open);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", desk.lookedAt);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", desk.lookedAt);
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
      <Route path="/chat/:threadId" element={<ChatPage />} />
      {/* Every screen is under /chat, the scope of the installed app. */}
      <Route path="/chat/approvals" element={<ApprovalsPage />} />
      <Route path="/approvals" element={<Navigate to="/chat/approvals" replace />} />
      <Route path="*" element={<Navigate to="/chat" replace />} />
    </Routes>
  );
}
