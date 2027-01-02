import type { CheckResult } from "@opsbot-desk/server/api";
import { useEffect, useState } from "react";
import { useDeskState } from "@/lib/desk-context.ts";
import { approvalsLine } from "@/lib/approval.ts";
import { when } from "@/lib/format.ts";
import { notSaved } from "@/lib/records.ts";
import { type PushState, pushState, turnOffPush, turnOnPush } from "@/lib/push.ts";
import { Icon } from "./Icon.tsx";
import { WhyOff } from "./WhyOff.tsx";

const FAILED = {
  integrity: "The nightly check of this Desk failed.",
  backup: "The nightly backup failed.",
};
const UNRECORDED = {
  integrity: "The last check could not be recorded.",
  backup: "The last backup could not be recorded.",
};
const PASSED = { integrity: "Checked", backup: "Backed up" };

const NOTICE =
  "border-ink bg-card rounded-input text-hint my-3 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 border px-4 py-3";

/** A failed check, or a change that is not saved yet, where it cannot be missed. Nothing while all is well. */
export function FailedChecks({ checks, now }: { checks: CheckResult[]; now: number }) {
  const { sheets } = useDeskState();
  const unsaved = notSaved(sheets).map((says) => (
    <div key={says} role="status" className={NOTICE}>
      <Icon name="alert" />
      <p className="[overflow-wrap:anywhere]">{says}</p>
    </div>
  ));
  const failed = checks
    .filter((check) => !check.ok)
    .map((check) => (
      <div key={check.kind} role="alert" className={NOTICE}>
        <Icon name="alert" />
        <p className="[overflow-wrap:anywhere]">
          <b>{(check.recorded ? FAILED : UNRECORDED)[check.kind]}</b> {check.detail}{" "}
          <span className="text-muted">{when(check.at, now)}</span>
        </p>
      </div>
    ));
  return [...unsaved, ...failed];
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
      <div>
        <p>{approvalsLine(me.approvals)}</p>
        {!me.approvals.on && <WhyOff />}
      </div>
      {me.dev && <p>Development mode: sign-in is off.</p>}
    </section>
  );
}
