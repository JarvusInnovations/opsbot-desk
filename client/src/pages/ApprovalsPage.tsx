import type { StandingApproval } from "@opsbot-desk/server/api";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ModeMark, UnusualTarget } from "@/components/ApprovalCard.tsx";
import { Icon } from "@/components/Icon.tsx";
import { PresenceLine } from "@/components/PresenceLine.tsx";
import { CallFailed } from "@/lib/api.ts";
import { useDesk, useDeskState, useNow } from "@/lib/desk-context.ts";
import { reportOf } from "@/lib/approval.ts";
import { count, moment, until } from "@/lib/format.ts";

const wordsOf = (error: unknown) =>
  error instanceof CallFailed ? error.message : "That did not work. Try again.";

const isOver = ({ ended_at: ended, ends }: StandingApproval, now: number) =>
  Boolean(ended ?? (ends && Date.parse(ends) <= now));

/** One standing approval: what it covers, where it came from, and everything it has matched. */
function Row({ approval, now }: { approval: StandingApproval; now: number }) {
  const desk = useDesk();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { id, kind, targets, ends, at, from, uses, intact } = approval;
  const over = isOver(approval, now);
  const end = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await desk.endStanding(id);
    } catch (error) {
      setProblem(wordsOf(error));
    }
    setBusy(false);
    setAsking(false);
  };
  return (
    <li className="border-line border-b py-4">
      <h3 className="font-semibold [overflow-wrap:anywhere]">{kind}</h3>
      <p className="text-hint [overflow-wrap:anywhere]">
        {targets ? `Only on ${targets.join(", ")}` : "On any target"}
      </p>
      {targets?.map((target) => (
        <UnusualTarget key={target} target={target} />
      ))}
      <p className="text-hint text-muted">
        Given {moment(at, now)}{" "}
        <Link to={`/chat/${from.thread}?m=${from.message}`} className="underline">
          in this chat
        </Link>
        .{" "}
        {approval.ended_at
          ? `You ended it ${moment(approval.ended_at, now)}.`
          : ends
            ? `${over ? "It ended" : "Until"} ${until(ends, now)}.`
            : "Until you end it."}
      </p>
      <ModeMark mode={approval.mode} />
      {!intact && (
        <p role="alert" className="text-hint mt-1">
          <b>This does not count.</b> Its record was changed by something other than the Desk.
        </p>
      )}
      <div className="flex min-h-tap flex-wrap items-start justify-between gap-2">
        {uses.length ? (
          <details className="text-hint min-w-0 flex-1 basis-60">
            <summary className="min-h-tap decoration-control flex w-fit cursor-pointer list-none items-center gap-1 font-semibold underline underline-offset-[0.2em] [&::-webkit-details-marker]:hidden">
              <Icon name="down" size={16} />
              Used {count(uses.length, "time")}
            </summary>
            <ol className="grid gap-2 pb-2">
              {uses.toReversed().map((use) => (
                <li key={use.claim} className="[overflow-wrap:anywhere]">
                  <b>{use.target}</b>. {reportOf(use, now)}
                </li>
              ))}
            </ol>
          </details>
        ) : (
          <p className="min-h-tap text-hint flex items-center">
            {over ? "Never used" : "Not used yet"}
          </p>
        )}
        {!over &&
          (asking ? (
            <span className="flex gap-2">
              <button type="button" className="pill" disabled={busy} onClick={() => void end()}>
                Yes, end it
              </button>
              <button type="button" className="quiet" onClick={() => setAsking(false)}>
                Keep it
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="pill"
              aria-label={`End the approval for ${kind}`}
              onClick={() => setAsking(true)}
            >
              End
            </button>
          ))}
      </div>
      {problem && (
        <p role="alert" className="text-hint">
          {problem}
        </p>
      )}
    </li>
  );
}

/** Whether approvals count on this Desk, and every one that stands until it is ended. */
export function ApprovalsPage() {
  const desk = useDesk();
  const { me, standing } = useDeskState();
  const now = useNow();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    desk.loadStanding().then(
      () => setProblem(null),
      (error: unknown) => setProblem(wordsOf(error)),
    );
  }, [desk]);

  const current = standing?.filter((approval) => !isOver(approval, now)) ?? [];
  const over = standing?.filter((approval) => isOver(approval, now)) ?? [];
  const off = me?.approvals.on === false;
  return (
    <div className="flex h-(--app-height) flex-col">
      <PresenceLine now={now} />
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          <Link
            to="/chat"
            className="min-h-tap text-hint -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
          >
            <Icon name="back" />
            Chat
          </Link>
          <h1 className="text-lead font-extrabold">Standing approvals</h1>
          {off && (
            <section
              aria-label="Approvals are off"
              className="border-control bg-card rounded-input mt-4 border px-4 py-3"
            >
              <p className="font-semibold">Approvals are off on this Desk</p>
              <ul className="text-hint mt-1 grid gap-2">
                {me.approvals.reasons.map((reason) => (
                  <li key={reason} className="[overflow-wrap:anywhere]">
                    {reason}
                  </li>
                ))}
              </ul>
              <p className="text-hint text-muted mt-2">
                Until then nothing here counts as an approval, and the bot cannot ask for one here.
                Chat works as before.
              </p>
            </section>
          )}
          {me?.approvals.on && me.approvals.mode === "plain" && (
            <section
              aria-label="Approvals are on, in plain mode"
              className="border-line bg-card rounded-input mt-4 border px-4 py-3"
            >
              <p className="font-semibold">Approvals are on, in plain mode</p>
              <p className="text-hint mt-1">{me.approvals.means}</p>
            </section>
          )}
          <p className="text-hint text-muted mt-3">
            {me?.bot ?? "The bot"} does not ask again for these. You give one on a request, with
            “Always for this kind”.
          </p>
          {problem && (
            <p role="alert" className="mt-4">
              {problem}
            </p>
          )}
          {!standing && !problem && (
            <p role="status" className="text-muted mt-4">
              Loading
            </p>
          )}
          {standing && current.length === 0 && <p className="mt-4">None stands now.</p>}
          <ol className="mt-2">
            {current.map((approval) => (
              <Row key={approval.id} approval={approval} now={now} />
            ))}
          </ol>
          {over.length > 0 && (
            <section className="mt-6">
              <h2 className="section-label">Ended</h2>
              <ol>
                {over.map((approval) => (
                  <Row key={approval.id} approval={approval} now={now} />
                ))}
              </ol>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
