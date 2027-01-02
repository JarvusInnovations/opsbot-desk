import type { Message, Run } from "@opsbot-desk/server/api";
import { useState } from "react";
import { useDesk } from "@/lib/desk-context.ts";
import { count, took } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { Working } from "./Working.tsx";

function LiveRun({ message, run }: { message: Message; run: Run }) {
  const desk = useDesk();
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const stop = async () => {
    setStopping(true);
    setFailed(false);
    try {
      await desk.stop(message);
    } catch {
      setStopping(false);
      setFailed(true);
    }
  };
  const last = run.steps.length - 1;
  return (
    <div className="border-line bg-page rounded-input mt-2 grid justify-items-start gap-3 border px-4 py-3">
      <ol className="text-hint text-muted leading-relaxed">
        {run.steps.map((step, i) => (
          <li
            key={`${step.at}-${step.text}`}
            className={cn("flex items-center gap-2", i === last && "text-ink font-semibold")}
          >
            {i === last ? <Working /> : <Icon name="check" size={14} />}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <CodeWords text={step.text} />
              {i === last && "…"}
            </span>
          </li>
        ))}
      </ol>
      <button type="button" className="pill" disabled={stopping} onClick={() => void stop()}>
        {stopping ? "Stopping" : "Stop"}
      </button>
      {failed && (
        <p role="alert" className="text-hint">
          That did not get through. The work goes on. Try again.
        </p>
      )}
    </div>
  );
}

function EndedRun({
  message,
  run,
  bot,
  fixable,
}: {
  message: Message;
  run: Run;
  bot: string;
  /** The person's message to put back in the box, when there is one not sent again yet. */
  fixable: Message | null;
}) {
  const desk = useDesk();
  const [open, setOpen] = useState(false);
  const stopped = run.state === "stopped";
  const finished = stopped ? run.steps.slice(0, -1) : run.steps;
  const underWay = stopped ? run.steps.at(-1) : undefined;
  const list = `steps-${message.id}`;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={list}
        onClick={() => setOpen(!open)}
        className="min-h-tap text-hint text-muted flex items-center gap-2 font-semibold"
      >
        {stopped
          ? `Stopped after ${count(finished.length, "step")}`
          : `Worked for ${took(run.started_at, run.ended_at ?? run.started_at)} · ${count(run.steps.length, "step")}`}
        <Icon name="down" size={16} className={open ? "rotate-180" : ""} />
      </button>
      <ol
        id={list}
        hidden={!open}
        className="border-line text-hint text-muted mb-2 border-l-2 pl-3 leading-relaxed"
      >
        {finished.map((step) => (
          <li key={`${step.at}-${step.text}`} className="flex items-center gap-2">
            <Icon name="check" size={14} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <CodeWords text={step.text} />
            </span>
          </li>
        ))}
        {finished.length === 0 && <li>No step had finished.</li>}
      </ol>
      {stopped && (
        <>
          <p className="text-hint text-muted [overflow-wrap:anywhere]">
            {underWay && (
              <CodeWords text={`“${underWay.text}” was under way and may be half done. `} />
            )}
            {run.stop_seen
              ? `${bot} has seen that you stopped it.`
              : `${bot} finds out at its next step, and can post nothing more here.`}
          </p>
          {fixable && (
            <button type="button" className="pill mt-2" onClick={() => desk.fix(fixable)}>
              Fix and resend
            </button>
          )}
        </>
      )}
    </>
  );
}

/** The bot's work on one message: its steps while it goes on, one line when it has ended. */
export function RunView(props: { message: Message; bot: string; fixable: Message | null }) {
  const { run } = props.message;
  if (!run) {
    return null;
  }
  return run.state === "live" ? (
    <LiveRun message={props.message} run={run} />
  ) : (
    <EndedRun {...props} run={run} />
  );
}
