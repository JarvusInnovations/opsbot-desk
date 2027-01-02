import type {
  CardRecord,
  RecordDone,
  RecordName,
  RecordNote,
  RecordSheet,
  Synced,
  ThreadRecord,
  ToldRecord,
  YourStep,
} from "../api.ts";
import { isOver } from "../cards.ts";
import { newId } from "../ids.ts";
import { recordKey, recordsIn } from "../record-names.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** The record a card is posted as the face of. */
export type NewLink = RecordName & Partial<Pick<CardRecord, "title" | "url">>;

/** A record that needs the person, as the bot tells of it. */
export type NewTold = Pick<ToldRecord, "id" | "title"> &
  Partial<Pick<ToldRecord, "due" | "url" | "rank">> & {
    /** The thread it belongs to. Null: to none. Left out: nothing is said of it. */
    thread?: string | null;
    message?: string | null;
  };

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
  note: string | null;
  thread_id: string | null;
  message_id: string | null;
  thread_title: string;
  thread_icon: string | null;
}

interface PlaceRow {
  thread_id: string;
  message_id: string | null;
}

type DoneRow = Omit<RecordDone, "record"> & { sheet: string; record: string };

const named = <Row extends DoneRow>({ sheet, record, ...row }: Row) => ({
  ...row,
  record: { sheet, id: record },
});

/** How long after a Done the bot's word on its record counts, though nothing says it read the Done. */
const SURELY_READ_MS = 60 * 60_000;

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
        `${recordKey(record)} has a card already: ${live.id}, in thread ${live.thread_id}. Nothing was posted.`,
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
    if (!this.#place(record)) this.#put(record, thread, message);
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

  // --------------------------------------------------------------------- the thread

  /** Where a record belongs. Null: nobody said. */
  #place({ sheet, id }: RecordName): PlaceRow | null {
    return this.#lent.db
      .query(
        "SELECT thread_id, message_id FROM record_threads WHERE sheet = $sheet AND record = $id",
      )
      .get({ sheet, id }) as PlaceRow | null;
  }

  #put({ sheet, id }: RecordName, thread: string, message: string | null): void {
    this.#lent.db
      .query(
        `INSERT OR REPLACE INTO record_threads (sheet, record, thread_id, message_id)
         VALUES ($sheet, $id, $thread, $message)`,
      )
      .run({ sheet, id, thread, message });
  }

  #isThread(id: string): boolean {
    return this.#lent.db.query("SELECT 1 FROM threads WHERE id = $id").get({ id }) !== null;
  }

  #isIn(thread: string, message: string): boolean {
    const row = this.#lent.db
      .query("SELECT 1 FROM messages WHERE id = $message AND thread_id = $thread")
      .get({ thread, message });
    return row !== null;
  }

  /** Takes what a telling says of a record's thread. Returns why something of it was not taken. */
  #takePlace(record: RecordName, { thread, message }: Pick<NewTold, "thread" | "message">) {
    if (!thread) {
      if (thread === null) this.unlinkThread(record);
      return message ? "a message is taken only with its thread" : null;
    }
    if (!this.#isThread(thread)) return "there is no such thread, so its link is as it was";
    const before = this.#place(record);
    const isSame = before?.thread_id === thread;
    const isThere = !message || this.#isIn(thread, message);
    // Not to say which message is no word against the one that is known.
    const kept = isSame && (message === undefined || !isThere) ? before.message_id : null;
    this.#put(record, thread, (isThere && message) || kept);
    return isThere ? null : "the message is not in that thread, so it was left out";
  }

  /** The bot says where a record belongs. This and the next run in a transaction of the caller's. */
  linkThread(record: RecordName, thread: string, message: string | null): { listed: boolean } {
    if (!this.#isThread(thread)) throw new StoreError("not_found", "There is no such thread.");
    if (message && !this.#isIn(thread, message)) {
      throw new StoreError("not_found", "There is no such message in that thread.");
    }
    const before = this.#place(record);
    if (before?.thread_id !== thread || before.message_id !== message) {
      this.#put(record, thread, message);
      this.#lent.log("records.changed", null);
    }
    return { listed: this.#told(record.sheet, record.id) !== null };
  }

  /** It belongs to no thread. False: it did not before. */
  unlinkThread(record: RecordName): boolean {
    const { changes } = this.#lent.db
      .query("DELETE FROM record_threads WHERE sheet = $sheet AND record = $id")
      .run({ sheet: record.sheet, id: record.id });
    if (changes) this.#lent.log("records.changed", null);
    return changes > 0;
  }

  /** What a record is called that the person starts a thread from. Refused when that makes no sense now. */
  toStart(record: RecordName): string {
    const told = this.#told(record.sheet, record.id);
    if (!told) {
      throw new StoreError(
        "not_found",
        "This is not in the list any more, so no chat was started.",
      );
    }
    if (told.thread_id) {
      throw new StoreError("record_has_thread", "This has a chat by now, so no other was started.");
    }
    return told.title;
  }

  /** The person's message that started a thread from a record. */
  started(record: RecordName, title: string, thread: string, message: string): void {
    this.#lent.db
      .query(
        `INSERT INTO record_starts (message_id, sheet, record, title)
         VALUES ($message, $sheet, $id, $title)`,
      )
      .run({ message, sheet: record.sheet, id: record.id, title });
    this.#put(record, thread, message);
    this.#lent.log("records.changed", null);
  }

  /** The person sent a message again. Where the old one started the thread, the new one does now. */
  sentAgain(old: string, message: string): void {
    const { changes } = this.#lent.db
      .query(
        `INSERT INTO record_starts (message_id, sheet, record, title)
         SELECT $message, sheet, record, title FROM record_starts WHERE message_id = $old`,
      )
      .run({ old, message });
    if (!changes) return;
    this.#lent.db
      .query(
        `UPDATE record_threads SET message_id = $message WHERE message_id = $old
         AND (sheet, record) = (SELECT sheet, record FROM record_starts WHERE message_id = $old)`,
      )
      .run({ old, message });
    this.#lent.log("records.changed", null);
  }

  /** The record a message started its thread from. */
  startedFrom(message: string): (RecordName & { title: string }) | null {
    return this.#lent.db
      .query("SELECT sheet, record AS id, title FROM record_starts WHERE message_id = $message")
      .get({ message }) as (RecordName & { title: string }) | null;
  }

  /** The records that belong to a thread, and those that its messages name. */
  ofThread(thread: string): ThreadRecord[] {
    const { db } = this.#lent;
    const linked = db
      .query("SELECT sheet, record AS id FROM record_threads WHERE thread_id = $thread")
      .all({ thread }) as RecordName[];
    const started = db
      .query(
        `SELECT s.sheet, s.record AS id FROM record_starts s
         JOIN messages m ON m.id = s.message_id WHERE m.thread_id = $thread`,
      )
      .all({ thread }) as RecordName[];
    const found = new Map<string, ThreadRecord | null>();
    const find = (record: RecordName) => {
      const key = recordKey(record);
      if (!found.has(key)) found.set(key, this.#inThread(record, thread));
      return found.get(key) !== null;
    };
    for (const record of [...linked, ...started]) find(record);
    const naming = db
      .query(
        `SELECT text FROM messages WHERE thread_id = $thread AND EXISTS
           (SELECT 1 FROM (SELECT sheet FROM told_sheets UNION SELECT sheet FROM record_links) s
            WHERE instr(text, s.sheet || ':'))`,
      )
      .all({ thread }) as { text: string }[];
    for (const { text } of naming) recordsIn(text, find);
    const time = ({ due }: ThreadRecord) => (due ? Date.parse(due) : Number.POSITIVE_INFINITY);
    return [...found.values()]
      .filter((record) => record !== null)
      .toSorted((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : 0));
  }

  /** A record as a thread shows it. Null: the Desk knows nothing of it. */
  #inThread({ sheet, id }: RecordName, thread: string): ThreadRecord | null {
    const record = { sheet, id };
    const told = this.#told(sheet, id);
    const link = this.#latest(record);
    const live = this.#live(record);
    const title =
      told?.title ?? link?.title ?? (link && this.#face(link.id).title) ?? this.#startTitle(record);
    if (title === null) return null;
    const isCard = live || (told && this.#isShownByCard(record, this.#toldAt(sheet) ?? ""));
    const place = this.#place(record);
    return {
      ...record,
      title,
      due: told?.due ?? null,
      stands: isCard ? "card" : !told ? "gone" : told.sent_at ? "sent" : "open",
      sent: told?.sent_at ?? null,
      sent_read: told?.sent_read === 1,
      note: told?.note ?? null,
      link: place && { thread: place.thread_id, message: place.message_id },
      card: live?.thread_id === thread ? live.message_id : null,
    };
  }

  /** What a record was called when a thread was started from it. */
  #startTitle({ sheet, id }: RecordName): string | null {
    const row = this.#lent.db
      .query(
        `SELECT s.title FROM record_starts s JOIN messages m ON m.id = s.message_id
         WHERE s.sheet = $sheet AND s.record = $id ORDER BY m.seq DESC LIMIT 1`,
      )
      .get({ sheet, id }) as { title: string } | null;
    return row?.title ?? null;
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
           d.read_ended_at IS NOT NULL AS sent_read, d.note,
           p.thread_id, p.message_id, c.title AS thread_title,
           nullif(coalesce(c.person_icon, c.bot_icon), '') AS thread_icon
         FROM told_records t
         LEFT JOIN record_dones d ON d.sheet = t.sheet AND d.record = t.id AND d.settled = 0
         LEFT JOIN record_threads p ON p.sheet = t.sheet AND p.record = t.id
         LEFT JOIN threads c ON c.id = p.thread_id
         WHERE t.sheet = $sheet AND ($id IS NULL OR t.id = $id) ORDER BY t.place`,
      )
      .all({ sheet, id }) as ToldRow[];
  }

  #told(sheet: string, id: string): ToldRow | null {
    return this.#rows(sheet, id)[0] ?? null;
  }

  /** Takes in all the records of a sheet that need the person, in place of those it had. */
  sync(sheet: string, records: NewTold[]): Synced {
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
    const dropped: Synced["dropped"] = [];
    records.forEach(({ id, title, due = null, url = null, rank = null, ...link }, place) => {
      const record = { sheet, id };
      insert.run({ sheet, id, place, title, due, url, rank, since: since.get(id) ?? at });
      this.#rename(record, { title, url });
      const why = this.#takePlace(record, link);
      if (why) dropped.push({ record: recordKey(record), why });
    });
    // The bot has read these, so what it says of their records now is its word on them.
    db.query(
      `UPDATE record_dones SET settled = 1 WHERE sheet = $sheet AND settled = 0
       AND (read_at IS NOT NULL OR at < $sure
         OR NOT EXISTS (SELECT 1 FROM told_records t WHERE t.sheet = $sheet AND t.id = record))`,
    ).run({ sheet, sure: new Date(Date.parse(at) - SURELY_READ_MS).toISOString() });
    log("records.changed", null);
    return { records: records.length, told_at: at, dropped };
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

  #record(
    sheet: string,
    { sent_at, sent_read, thread_id, message_id, thread_title, thread_icon, ...row }: ToldRow,
  ): ToldRecord {
    return {
      sheet,
      ...row,
      sent: sent_at,
      sent_read: sent_read === 1,
      thread: thread_id
        ? { id: thread_id, message: message_id, title: thread_title, icon: thread_icon }
        : null,
    };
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
        `SELECT id, sheet, record, title, url, number, at, note FROM record_dones
         WHERE ${where} ORDER BY at, number LIMIT 200`,
      )
      .all(values) as DoneRow[];
    return rows.map(named);
  }

  /**
   * The person marks a record without a card as done. Saying it again changes nothing, until the bot
   * has read it and named the record once more.
   */
  markDone(
    record: RecordName,
    by: string,
    note: string | null = null,
  ): { done: RecordDone; repeated: boolean } {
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
        `INSERT INTO record_dones (id, sheet, record, title, url, number, at, by, note, note_at)
         VALUES ($done, $sheet, $id, $title, $url, $number, $at, $by, $note, iif($note IS NULL, NULL, $at))`,
      ).run({
        done: newId(),
        sheet,
        id,
        title: told.title,
        url: told.url,
        number: (before?.number ?? 0) + 1,
        at: at(),
        by,
        note,
      });
      log("record.done", null);
      return { done: latest() as RecordDone, repeated: false };
    });
  }

  /**
   * The person's note on a Done. It is a part of that as long as the bot has not got it. After that it
   * is a thing of its own for the bot, and the Done counts as not read until the bot has read the note.
   */
  note(id: string, note: string): { done: RecordDone; follows: RecordNote | null } {
    const { db, at, log, write } = this.#lent;
    return write(() => {
      const row = db
        .query("SELECT handed_at, note FROM record_dones WHERE id = $id")
        .get({ id }) as { handed_at: string | null; note: string | null } | null;
      if (!row) throw new StoreError("not_found", "This was not marked as done here.");
      const shown = () => this.#dones("id = $id", { id })[0] as RecordDone;
      if (row.note === note) return { done: shown(), follows: null };
      if (row.note !== null) {
        throw new StoreError("already_answered", "There is a note on this already.");
      }
      if (row.handed_at === null) {
        db.query("UPDATE record_dones SET note = $note, note_at = $at WHERE id = $id").run({
          id,
          note,
          at: at(),
        });
        log("records.changed", null);
        return { done: shown(), follows: null };
      }
      const key = newId();
      db.query(
        `UPDATE record_dones SET note = $note, note_at = $at, note_id = $key, read_at = NULL,
         read_ended_at = NULL WHERE id = $id`,
      ).run({ id, note, key, at: at() });
      log("record.done", null);
      return { done: shown(), follows: this.#notes("note_id = $key", { key })[0] ?? null };
    });
  }

  /** The notes the bot gets by themselves. */
  #notes(where: string, values: Record<string, string>): RecordNote[] {
    const rows = this.#lent.db
      .query(
        `SELECT note_id AS id, sheet, record, title, url, number, note_at AS at, note FROM record_dones
         WHERE note_id IS NOT NULL AND ${where} ORDER BY note_at, number LIMIT 200`,
      )
      .all(values) as (DoneRow & { note: string })[];
    return rows.map(named);
  }

  /**
   * What the person marked as done since a time, and the notes that follow a Done, oldest first. From
   * here on the bot has these, unless it only peeks.
   */
  handOver(since: string, isPeek: boolean): { done: RecordDone[]; notes: RecordNote[] } {
    const { db, at, write } = this.#lent;
    return write(() => {
      const done = this.#dones("at >= $since", { since });
      const notes = this.#notes("note_at >= $since", { since });
      if (!isPeek) {
        db.query(
          `UPDATE record_dones SET handed_at = $at
           WHERE handed_at IS NULL AND id IN (SELECT value FROM json_each($ids))`,
        ).run({ at: at(), ids: JSON.stringify(done.map(({ id }) => id)) });
      }
      // What comes by itself is not said twice.
      const apart = db.query("SELECT 1 FROM record_dones WHERE id = $id AND note_id IS NOT NULL");
      return {
        done: done.map((one) =>
          one.note && apart.get({ id: one.id }) ? { ...one, note: null } : one,
        ),
        notes,
      };
    });
  }

  /**
   * The bot has read a Done, or the note that followed it, in a transaction of the caller's. False for
   * any other id, and the second time.
   */
  markRead(id: string): boolean {
    const { changes } = this.#lent.db
      .query(
        `UPDATE record_dones SET read_at = $at
         WHERE coalesce(note_id, id) = $id AND read_at IS NULL`,
      )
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
