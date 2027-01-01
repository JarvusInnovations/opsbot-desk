import type { CheckResult } from "@opsbot-desk/server/api";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useDeskState } from "@/lib/desk-context.ts";
import { when } from "@/lib/format.ts";
import { type PushState, pushState, turnOffPush, turnOnPush } from "@/lib/push.ts";
import { Icon } from "./Icon.tsx";

const FAILED = {
  integrity: "The nightly check of this Desk failed.",
  backup: "The nightly backup failed.",
};
const UNRECORDED = {
  integrity: "The last check could not be recorded.",
  backup: "The last backup could not be recorded.",
};
const PASSED = { integrity: "Checked", backup: "Backed up" };

/** A failed check, where it cannot be missed. Shows nothing while all is well. */
export function FailedChecks({ checks, now }: { checks: CheckResult[]; now: number }) {
  return checks
    .filter((check) => !check.ok)
    .map((check) => (
      <div
        key={check.kind}
        role="alert"
        className="border-ink bg-card rounded-input text-hint mt-4 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 border px-4 py-3"
      >
        <Icon name="alert" />
        <p className="[overflow-wrap:anywhere]">
          <b>{(check.recorded ? FAILED : UNRECORDED)[check.kind]}</b> {check.detail}{" "}
          <span className="text-muted">{when(check.at, now)}</span>
        </p>
      </div>
    ));
}

function Notifications({ pushKey }: { pushKey: string }) {
  const [state, setState] = useState<PushState | null>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    let current = true;
    pushState(pushKey).then(
      (found) => current && setState(found),
      () => current && setState("unsupported"),
    );
    return () => {
      current = false;
    };
  }, [pushKey]);

  const change = async (work: () => Promise<PushState>) => {
    setProblem(false);
    try {
      setState(await work());
    } catch {
      setProblem(true);
    }
  };
  return (
    <div>
      {state === "off" && (
        <button
          type="button"
          className="pill"
          onClick={() => void change(() => turnOnPush(pushKey))}
        >
          Turn on notifications
        </button>
      )}
      {state === "on" && (
        <p className="flex flex-wrap items-center">
          This device is told when an answer lands.
          <button type="button" className="quiet" onClick={() => void change(turnOffPush)}>
            Turn off
          </button>
        </p>
      )}
      {state === "blocked" && (
        <p>Notifications are blocked for this page in the browser’s settings.</p>
      )}
      {state === "install-first" && (
        <p>
          To be told when an answer lands, add this page to your home screen: Share, then Add to
          Home Screen.
        </p>
      )}
      {problem && <p role="alert">That did not work on this device. Try again.</p>}
    </div>
  );
}

/** The quiet facts at the foot of the list: notifications here, and last night's checks. */
export function ThisDesk({ now }: { now: number }) {
  const { me } = useDeskState();
  if (!me) {
    return null;
  }
  const passed = me.checks.filter((check) => check.ok);
  return (
    <section aria-label="This Desk" className="text-hint text-muted mt-6 grid gap-2 pb-6">
      <Notifications pushKey={me.push_key} />
      {passed.length > 0 && (
        <p>{passed.map((check) => `${PASSED[check.kind]} ${when(check.at, now)}`).join(" · ")}</p>
      )}
      <p className="flex flex-wrap items-center gap-x-3">
        {me.approvals.on ? "You can approve things here." : "Approvals are off on this Desk."}
        <Link to="/chat/approvals" className="quiet min-w-tap px-0">
          {me.approvals.on ? "Standing approvals" : "Why"}
        </Link>
      </p>
      {me.dev && <p>Development mode: sign-in is off.</p>}
    </section>
  );
}
