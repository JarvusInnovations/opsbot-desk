import type {
  CardRecord,
  RecordDone,
  RecordName,
  RecordSheet,
  ToldRecord,
  YourStep,
} from "../api.ts";
import { isOver } from "../cards.ts";
import { newId } from "../ids.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** The record a card is posted as the face of. */
export type NewLink = RecordName & Partial<Pick<CardRecord, "title" | "url">>;

/** A record that needs the person, as the bot tells of it. */
export type NewTold = Pick<ToldRecord, "id" | "title"> &
  Partial<Pick<ToldRecord, "due" | "url" | "rank">>;

/** What a card can be that is the face of a record. Another kind joins here. */
type Face = YourStep;

/** A record of a sheet as the bot finds it in the list. */
export type ListedRecord = ToldRecord & {
  /** The card that is its face. Null: it is a row, or its card has ended. */
  card: { id: string; thread: string; message: string } | null;
};

interface LinkRow {
  id: string;
  thread_id: string;
  message_id: string;
  sheet: string;
  record: string;
  title: string | null;
  url: string | null;
  closed_at: string | null;
  outcome: string | null;
}

interface ToldRow {
  id: string;
  title: string;
  due: string | null;
  url: string | null;
  rank: number | null;
  since: string;
  sent_at: string | null;
  sent_read: number;
}

/** How long after a Done the bot's word on its record counts, though nothing says it read the Done. */
const SURELY_READ_MS = 60 * 60_000;

const nameOf = ({ sheet, id }: RecordName) => `${sheet}:${id}`;

/** In a sheet: what is due first, then the bot's rank, then the oldest. What has none comes last. */
function byDue(a: ToldRow, b: ToldRow): number {
  const order = (x: number | null, y: number | null) =>
    x === y ? 0 : x === null ? 1 : y === null ? -1 : x - y;
  const time = (at: string | null) => (at ? Date.parse(at) : null);
  return (
    order(time(a.due), time(b.due)) || order(a.rank, b.rank) || order(time(a.since), time(b.since))
  );
}

/**
 * The bot's own records, as far as the Desk hears of them: which of them a card is the face of, and
 * which the bot last said need the person. The second is a mirror of what it said and nothing more.
 */
export class RecordRows {
  readonly #lent: Lent;
  /** The card's thing as it stands, by its id. */
  readonly #face: (id: string) => Face;

  constructor(lent: Lent, face: (id: string) => Face) {
    this.#lent = lent;
    this.#face = face;
  }

  // ----------------------------------------------------------------------- the link

  /** What a card is the face of, by the id of what the card names. */
  of(id: string): CardRecord | null {
    const row = this.#lent.db
      .query("SELECT * FROM record_links WHERE id = $id")
      .get({ id }) as LinkRow | null;
    return (
      row && {
        sheet: row.sheet,
        id: row.record,
        title: row.title,
        url: row.url,
        closed: row.closed_at === null ? null : { at: row.closed_at, outcome: row.outcome },
      }
    );
  }

  /** The latest card of a record. Only that one can still be its face. */
  #latest({ sheet, id }: RecordName): LinkRow | null {
    return this.#lent.db
      .query(
        "SELECT * FROM record_links WHERE sheet = $sheet AND record = $id ORDER BY seq DESC LIMIT 1",
      )
      .get({ sheet, id }) as LinkRow | null;
  }

  /** The card that is the face of a record now. */
  #live(record: RecordName): LinkRow | null {
    const link = this.#latest(record);
    return link && !isOver(this.#face(link.id)) ? link : null;
  }

  /** Makes a card the face of a record, in a transaction of the caller's. A record has one at a time. */
  link(id: string, thread: string, message: string, record: NewLink): void {
    const live = this.#live(record);
    if (live) {
      throw new StoreError(
        "record_has_card",
        `${nameOf(record)} has a card already: ${live.id}, in thread ${live.thread_id}. Nothing was posted.`,
      );
    }
    const told = this.#told(record.sheet, record.id);
    this.#lent.db
      .query(
        `INSERT INTO record_links (id, thread_id, message_id, sheet, record, title, url)
         VALUES ($id, $thread, $message, $sheet, $record, $title, $url)`,
      )
      .run({
        id,
        thread,
        message,
        sheet: record.sheet,
        record: record.id,
        title: record.title ?? told?.title ?? null,
        url: record.url ?? told?.url ?? null,
      });
    // It was a row until now.
    if (told) this.#lent.log("records.changed", null);
  }

  /** Gives the card that is the face of a record what the record is called now. */
  #rename(record: RecordName, { title, url }: Pick<CardRecord, "title" | "url">): LinkRow | null {
    const live = this.#live(record);
    if (live && (live.title !== title || live.url !== url)) {
      this.#lent.db
        .query("UPDATE record_links SET title = $title, url = $url WHERE id = $id")
        .run({ id: live.id, title, url });
      this.#lent.log("message.changed", live.thread_id, live.message_id);
    }
    return live;
  }

  /** The record is called something else now. This and the next two run in a transaction of the caller's. */
  changed(record: RecordName, title: string): { card: string | null } {
    const { db, log } = this.#lent;
    const told = this.#told(record.sheet, record.id);
    if (told && told.title !== title) {
      db.query("UPDATE told_records SET title = $title WHERE sheet = $sheet AND id = $id").run({
        ...record,
        title,
      });
      log("records.changed", null);
    }
    const live = this.#live(record);
    if (live) this.#rename(record, { title, url: live.url });
    return { card: live?.id ?? null };
  }

  /**
   * The record is closed on the bot's side. It leaves the list, and its card ends. `end` ends what the
   * card names. It says whether the card has an ending of its own for it.
   */
  closed(
    record: RecordName,
    outcome: string | null,
    end: (id: string) => boolean,
  ): { card: string | null } {
    const { db, at, log } = this.#lent;
    const gone = db
      .query("DELETE FROM told_records WHERE sheet = $sheet AND id = $id")
      .run({ ...record });
    if (gone.changes) log("records.changed", null);
    const live = this.#live(record);
    if (!live) return { card: null };
    if (!end(live.id)) {
      db.query("UPDATE record_links SET closed_at = $at, outcome = $outcome WHERE id = $id").run({
        id: live.id,
        at: at(),
        outcome,
      });
      log("message.changed", live.thread_id, live.message_id);
    }
    return { card: live.id };
  }

  // --------------------------------------------------------------------- the mirror

  /** When the bot last told of a sheet. Null: it never did. */
  #toldAt(sheet: string): string | null {
    const row = this.#lent.db
      .query("SELECT told_at FROM told_sheets WHERE sheet = $sheet")
      .get({ sheet }) as { told_at: string } | null;
    return row?.told_at ?? null;
  }

  #rows(sheet: string, id: string | null = null): ToldRow[] {
    return this.#lent.db
      .query(
        `SELECT t.id, t.title, t.due, t.url, t.rank, t.since, d.at AS sent_at,
           d.read_ended_at IS NOT NULL AS sent_read FROM told_records t
         LEFT JOIN record_dones d ON d.sheet = t.sheet AND d.record = t.id AND d.settled = 0
         WHERE t.sheet = $sheet AND ($id IS NULL OR t.id = $id) ORDER BY t.place`,
      )
      .all({ sheet, id }) as ToldRow[];
  }

  #told(sheet: string, id: string): ToldRow | null {
    return this.#rows(sheet, id)[0] ?? null;
  }

  /** Takes in all the records of a sheet that need the person, in place of those it had. */
  sync(sheet: string, records: NewTold[]): { records: number; told_at: string } {
    const { db, at: now, log } = this.#lent;
    const ids = new Set<string>();
    for (const { id } of records) {
      if (ids.has(id)) throw new StoreError("invalid", `${id} is there twice. Nothing was taken.`);
      ids.add(id);
    }
    const at = now();
    const since = new Map(this.#rows(sheet).map((row) => [row.id, row.since]));
    db.query("DELETE FROM told_records WHERE sheet = $sheet").run({ sheet });
    db.query("INSERT OR REPLACE INTO told_sheets (sheet, told_at) VALUES ($sheet, $at)").run({
      sheet,
      at,
    });
    const insert = db.query(
      `INSERT INTO told_records (sheet, id, place, title, due, url, rank, since)
       VALUES ($sheet, $id, $place, $title, $due, $url, $rank, $since)`,
    );
    records.forEach(({ id, title, due = null, url = null, rank = null }, place) => {
      insert.run({ sheet, id, place, title, due, url, rank, since: since.get(id) ?? at });
      this.#rename({ sheet, id }, { title, url });
    });
    // The bot has read these, so what it says of their records now is its word on them.
    db.query(
      `UPDATE record_dones SET settled = 1 WHERE sheet = $sheet AND settled = 0
       AND (read_at IS NOT NULL OR at < $sure
         OR NOT EXISTS (SELECT 1 FROM told_records t WHERE t.sheet = $sheet AND t.id = record))`,
    ).run({ sheet, sure: new Date(Date.parse(at) - SURELY_READ_MS).toISOString() });
    log("records.changed", null);
    return { records: records.length, told_at: at };
  }

  /**
   * Whether the card of a record stands for it, so that it is no row. So it does while it is not over,
   * and after an answer that ended it until the bot has read that and told of the sheet again.
   */
  #isShownByCard(record: RecordName, toldAt: string): boolean {
    const link = this.#latest(record);
    if (!link) return false;
    const step = this.#face(link.id);
    if (!isOver(step)) return true;
    const last = step.answers.at(-1);
    if (step.withdrawn || step.record?.closed || !last) return false;
    const isUnread = last.stage !== null && !["reading", "read"].includes(last.stage.name);
    return isUnread || (last.check?.at ?? last.at) >= toldAt;
  }

  /** What needs the person and has no card, by sheet. Of a sheet never told of, only its name. */
  withoutCard(): RecordSheet[] {
    const { db } = this.#lent;
    const told = db.query("SELECT sheet, told_at FROM told_sheets").all() as {
      sheet: string;
      told_at: string;
    }[];
    const all: RecordSheet[] = told.map(({ sheet, told_at }) => ({
      sheet,
      told_at,
      records: this.#rows(sheet)
        .toSorted(byDue)
        .filter(({ id }) => !this.#isShownByCard({ sheet, id }, told_at))
        .map((row) => this.#record(sheet, row)),
    }));
    const untold = db
      .query(
        `SELECT id, sheet FROM record_links
         WHERE closed_at IS NULL AND sheet NOT IN (SELECT sheet FROM told_sheets)`,
      )
      .all() as { id: string; sheet: string }[];
    const names = untold.filter(({ id }) => !isOver(this.#face(id))).map(({ sheet }) => sheet);
    for (const sheet of new Set(names)) all.push({ sheet, told_at: null, records: [] });
    return all
      .filter(({ told_at, records }) => told_at === null || records.length)
      .toSorted((a, b) => (a.sheet < b.sheet ? -1 : 1));
  }

  #record(sheet: string, { sent_at, sent_read, ...row }: ToldRow): ToldRecord {
    return { sheet, ...row, sent: sent_at, sent_read: sent_read === 1 };
  }

  /** What the Desk was told, for the bot to look at. */
  list(sheet?: string): { sheet: string; told_at: string; records: ListedRecord[] }[] {
    const told = this.#lent.db
      .query(
        "SELECT sheet, told_at FROM told_sheets WHERE $sheet IS NULL OR sheet = $sheet ORDER BY sheet",
      )
      .all({ sheet: sheet ?? null }) as { sheet: string; told_at: string }[];
    return told.map((one) => ({
      ...one,
      records: this.#rows(one.sheet)
        .toSorted(byDue)
        .map((row) => {
          const live = this.#live({ sheet: one.sheet, id: row.id });
          return {
            ...this.#record(one.sheet, row),
            card: live && { id: live.id, thread: live.thread_id, message: live.message_id },
          };
        }),
    }));
  }

  // ------------------------------------------------------------------------ a done

  #dones(where: string, values: Record<string, string>): RecordDone[] {
    const rows = this.#lent.db
      .query(
        `SELECT id, sheet, record, title, url, number, at FROM record_dones
         WHERE ${where} ORDER BY at, number LIMIT 200`,
      )
      .all(values) as (Omit<RecordDone, "record"> & { sheet: string; record: string })[];
    return rows.map(({ sheet, record, ...row }) => ({ ...row, record: { sheet, id: record } }));
  }

  /**
   * The person marks a record without a card as done. Saying it again changes nothing, until the bot
   * has read it and named the record once more.
   */
  markDone(record: RecordName, by: string): { done: RecordDone; repeated: boolean } {
    const { db, at, log, write } = this.#lent;
    const { sheet, id } = record;
    return write(() => {
      const told = this.#told(sheet, id);
      if (!told) throw new StoreError("not_found", "This is not in the list any more.");
      const latest = () =>
        this.#dones(
          `sheet = $sheet AND record = $id AND number =
           (SELECT max(number) FROM record_dones WHERE sheet = $sheet AND record = $id)`,
          { sheet, id },
        )[0];
      const before = latest();
      if (told.sent_at && before) return { done: before, repeated: true };
      if (this.#isShownByCard(record, this.#toldAt(sheet) ?? "")) {
        throw new StoreError("record_has_card", "This has a card in a chat. Answer it there.");
      }
      db.query(
        `INSERT INTO record_dones (id, sheet, record, title, url, number, at, by)
         VALUES ($done, $sheet, $id, $title, $url, $number, $at, $by)`,
      ).run({
        done: newId(),
        sheet,
        id,
        title: told.title,
        url: told.url,
        number: (before?.number ?? 0) + 1,
        at: at(),
        by,
      });
      log("record.done", null);
      return { done: latest() as RecordDone, repeated: false };
    });
  }

  /** What the person marked as done since a time, oldest first. */
  donesSince(since: string): RecordDone[] {
    return this.#dones("at >= $since", { since });
  }

  /** The bot has read a Done, in a transaction of the caller's. False for any other id, and the second time. */
  markRead(id: string): boolean {
    const { changes } = this.#lent.db
      .query("UPDATE record_dones SET read_at = $at WHERE id = $id AND read_at IS NULL")
      .run({ id, at: this.#lent.at() });
    return changes > 0;
  }

  /** The work in which the bot read any has ended, in a transaction of the caller's. */
  endReading(): void {
    const { changes } = this.#lent.db
      .query(
        "UPDATE record_dones SET read_ended_at = $at WHERE read_at IS NOT NULL AND read_ended_at IS NULL",
      )
      .run({ at: this.#lent.at() });
    if (changes) this.#lent.log("records.changed", null);
  }
}
