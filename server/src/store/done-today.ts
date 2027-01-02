import type { Database } from "bun:sqlite";
import type { DoneLine } from "../api.ts";

type Row = Pick<DoneLine, "id" | "kind" | "text" | "at" | "message" | "card"> & {
  /** Of an approval request: how many actions it has. */
  actions: number | null;
  thread: string | null;
  title: string | null;
  icon: string | null;
};

/**
 * What the person finished from one moment until another, the latest first. A Can't and a Later are not
 * among it, and a Done on a step is not once a check found it not done. What was withdrawn or ended
 * unanswered has no answer. An old question that was answered by writing back has none on its card.
 */
export function finishedBetween(db: Database, from: string, to: string): DoneLine[] {
  const rows = db
    .query(
      `WITH finished AS (
         SELECT a.id, 'ask' AS kind, a.body ->> '$.text' AS text, w.at, a.thread_id, a.message_id,
           NULL AS actions
         FROM ask_answers w JOIN asks a ON a.id = w.ask_id WHERE w.in_message IS NULL
         UNION ALL
         SELECT d.id, 'decisions', d.body ->> '$.title', w.at, d.thread_id, d.message_id, NULL
         FROM decision_answers w JOIN decisions d ON d.id = w.decisions_id
         UNION ALL
         SELECT id, 'approval', body ->> '$.actions[0].line', answered_at, thread_id, message_id,
           json_array_length(body, '$.actions')
         FROM approval_requests WHERE answered_at IS NOT NULL
         UNION ALL
         SELECT w.id, 'step', s.body ->> '$.title', w.at, s.thread_id, s.message_id, NULL
         FROM your_step_answers w JOIN your_steps s ON s.id = w.step_id
         WHERE w.answer = 'done' AND w.check_ok IS NOT 0
         UNION ALL
         SELECT d.id, 'record', d.title, d.at, p.thread_id, p.message_id, NULL
         FROM record_dones d
         LEFT JOIN record_threads p ON p.sheet = d.sheet AND p.record = d.record
       )
       SELECT f.id, f.kind, f.text, f.at, f.actions, f.message_id AS message, t.id AS thread, t.title,
         nullif(coalesce(t.person_icon, t.bot_icon), '') AS icon,
         (SELECT c.id FROM cards c WHERE c.message_id = f.message_id AND c.kind = f.kind
            AND coalesce(c.body ->> '$.ask', c.body ->> '$.decisions', c.body ->> '$.request',
                         c.body ->> '$.step')
              = coalesce((SELECT step_id FROM your_step_answers WHERE id = f.id), f.id)) AS card
       FROM finished f LEFT JOIN threads t ON t.id = f.thread_id
       WHERE f.at >= $from AND f.at < $to ORDER BY f.at DESC, f.id`,
    )
    .all({ from, to }) as Row[];
  return rows.map(({ thread, title, icon, actions, text, ...row }) => ({
    ...row,
    text: actions && actions > 1 ? `${actions} actions: ${text}` : text,
    thread: thread === null ? null : { id: thread, title: title ?? "", icon },
  }));
}
