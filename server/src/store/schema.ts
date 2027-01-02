/** One entry per schema version. Never edit one that has shipped: add the next. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;

  CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    cursor INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX threads_by_cursor ON threads (cursor);

  CREATE TABLE messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    author TEXT NOT NULL CHECK (author IN ('person', 'bot')),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    landed INTEGER,
    run TEXT CHECK (run IN ('live', 'done', 'stopped')),
    run_ended_at TEXT,
    stop_seen_at TEXT,
    answers TEXT REFERENCES messages (id),
    replaced_by TEXT REFERENCES messages (id),
    send_key TEXT UNIQUE
  ) STRICT;
  CREATE INDEX messages_by_thread ON messages (thread_id, seq);
  CREATE INDEX messages_by_answers ON messages (answers) WHERE answers IS NOT NULL;
  CREATE INDEX messages_from_person ON messages (created_at) WHERE author = 'person';

  CREATE TABLE steps (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL REFERENCES messages (id),
    text TEXT NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX steps_by_message ON steps (message_id, seq);

  -- A card has its own row and id so a later kind can record an outcome against it.
  CREATE TABLE cards (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages (id),
    position INTEGER NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL
  ) STRICT;
  CREATE INDEX cards_by_message ON cards (message_id, position);

  -- blob names the file on disk. A resent message shares its blob with the one it replaces.
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    blob TEXT NOT NULL,
    message_id TEXT REFERENCES messages (id),
    position INTEGER NOT NULL DEFAULT 0,
    author TEXT NOT NULL CHECK (author IN ('person', 'bot')),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX attachments_by_message ON attachments (message_id, position);
  CREATE INDEX attachments_by_blob ON attachments (blob);

  CREATE TABLE reads (
    person TEXT NOT NULL,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    cursor INTEGER NOT NULL,
    PRIMARY KEY (person, thread_id)
  ) STRICT, WITHOUT ROWID;

  -- The change log behind live updates. AUTOINCREMENT, so a pruned cursor is never used again.
  CREATE TABLE changes (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    thread_id TEXT,
    message_id TEXT,
    at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    person TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE checks (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    ok INTEGER NOT NULL,
    at TEXT NOT NULL,
    detail TEXT NOT NULL
  ) STRICT;

  CREATE VIRTUAL TABLE messages_fts USING fts5 (
    text, content = 'messages', content_rowid = 'seq', tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER messages_fts_insert AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (rowid, text) VALUES (new.seq, new.text);
  END;
  CREATE TRIGGER messages_fts_update AFTER UPDATE OF text ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, text) VALUES ('delete', old.seq, old.text);
    INSERT INTO messages_fts (rowid, text) VALUES (new.seq, new.text);
  END;
  `,
  `
  -- Null on the bot's messages, and on what was sent before stages were kept. A message is sent
  -- at its created_at.
  ALTER TABLE messages ADD COLUMN stage TEXT
    CHECK (stage IN ('sent', 'delivered', 'waiting', 'reading'));
  ALTER TABLE messages ADD COLUMN delivered_at TEXT;
  ALTER TABLE messages ADD COLUMN waiting_at TEXT;
  ALTER TABLE messages ADD COLUMN reading_at TEXT;

  -- One row: what the bot's loop last said about itself.
  CREATE TABLE presence (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state TEXT NOT NULL CHECK (state IN ('idle', 'working', 'asleep')),
    text TEXT,
    since TEXT NOT NULL,
    heard_at TEXT NOT NULL
  ) STRICT;
  `,
  `
  -- Which of the person's messages a message of the bot's answers. One may answer several.
  CREATE TABLE answered (
    message_id TEXT NOT NULL REFERENCES messages (id),
    asked_id TEXT NOT NULL REFERENCES messages (id),
    PRIMARY KEY (message_id, asked_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX answered_by_asked ON answered (asked_id);
  INSERT INTO answered SELECT id, answers FROM messages WHERE answers IS NOT NULL;
  DROP INDEX messages_by_answers;
  ALTER TABLE messages DROP COLUMN answers;
  `,
  `
  -- What the bot asked to be allowed, as it asked it. The answer is a record, and is below.
  CREATE TABLE approval_requests (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    body TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    answered_at TEXT
  ) STRICT;
  CREATE INDEX approval_requests_answered ON approval_requests (answered_at)
    WHERE answered_at IS NOT NULL;

  -- The server's own log of the approval records it wrote, each whole as it was written. Rows are
  -- only ever added. A record in the repository counts only when it equals its latest row here.
  -- approval is set on a use, and names the request or the standing approval that was used.
  CREATE TABLE approval_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id TEXT NOT NULL,
    approval TEXT,
    event TEXT NOT NULL CHECK (event IN ('decided', 'claimed', 'used', 'ended')),
    record TEXT NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX approval_log_by_record ON approval_log (record_id, seq);
  CREATE INDEX approval_log_by_approval ON approval_log (approval, seq) WHERE approval IS NOT NULL;
  `,
  `
  -- A page is a folder of files the bot made. Each file is kept on disk as an attachment is, under
  -- its blob. Null until it is posted, and then on one message for good.
  CREATE TABLE pages (
    id TEXT PRIMARY KEY,
    message_id TEXT UNIQUE REFERENCES messages (id),
    title TEXT NOT NULL,
    files INTEGER NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE page_files (
    page_id TEXT NOT NULL REFERENCES pages (id),
    path TEXT NOT NULL,
    blob TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    PRIMARY KEY (page_id, path)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- The log takes one more event: a single-use approval taken back before it was used. SQLite cannot
  -- change a check, so the table is made again with every row as it was. approval is set on a use and
  -- on a withdrawal.
  CREATE TABLE approval_log_next (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id TEXT NOT NULL,
    approval TEXT,
    event TEXT NOT NULL CHECK (event IN ('decided', 'claimed', 'used', 'ended', 'withdrawn')),
    record TEXT NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  INSERT INTO approval_log_next (seq, record_id, approval, event, record, at)
    SELECT seq, record_id, approval, event, record, at FROM approval_log ORDER BY seq;
  DROP TABLE approval_log;
  ALTER TABLE approval_log_next RENAME TO approval_log;
  CREATE INDEX approval_log_by_record ON approval_log (record_id, seq);
  CREATE INDEX approval_log_by_approval ON approval_log (approval, seq) WHERE approval IS NOT NULL;
  `,
  `
  -- The workers the bot started, as its harness reports them. Only the last step is kept. ref is
  -- the harness's own key, and names one open work at a time. message_id is where its card is.
  CREATE TABLE work (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    label TEXT NOT NULL,
    kind TEXT,
    ref TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('running', 'waiting', 'finished', 'failed', 'stopped')),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    last_at TEXT NOT NULL,
    steps INTEGER NOT NULL DEFAULT 0,
    step TEXT,
    link TEXT,
    outcome TEXT,
    rev INTEGER NOT NULL DEFAULT 1,
    CHECK ((ended_at IS NULL) = (state IN ('running', 'waiting')))
  ) STRICT;
  CREATE UNIQUE INDEX work_open ON work (ref) WHERE ended_at IS NULL;
  CREATE INDEX work_by_ref ON work (ref, seq);
  CREATE INDEX work_by_thread ON work (thread_id, seq);

  CREATE INDEX changes_of_steps ON changes (message_id) WHERE type = 'work.stepped';
  `,
  `
  -- The pull requests and issues that messages name. key is the repository in lower case and the
  -- number. seen holds what each address of GitHub's answered last and its version. next_at is when
  -- to ask again, and null when nothing is to be asked. lively_at: last named or changed.
  CREATE TABLE item_references (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    repo TEXT NOT NULL,
    number INTEGER NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('pr', 'issue')),
    state TEXT NOT NULL DEFAULT 'unknown' CHECK
      (state IN ('unknown', 'open', 'draft', 'merged', 'closed', 'done', 'not_planned')),
    title TEXT,
    checks TEXT CHECK (checks IN ('passing', 'failing', 'pending')),
    review TEXT CHECK (review IN ('approved', 'changes_requested', 'waiting')),
    opened_at TEXT,
    seen TEXT NOT NULL DEFAULT '{}',
    lively_at TEXT NOT NULL,
    read_at TEXT,
    next_at TEXT,
    rev INTEGER NOT NULL DEFAULT 1
  ) STRICT;
  CREATE INDEX item_references_due ON item_references (next_at) WHERE next_at IS NOT NULL;
  CREATE TABLE mentions (
    message_id TEXT NOT NULL REFERENCES messages (id),
    reference_id TEXT NOT NULL REFERENCES item_references (id),
    thread_id TEXT NOT NULL REFERENCES threads (id),
    position INTEGER NOT NULL,
    PRIMARY KEY (message_id, reference_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX mentions_by_thread ON mentions (thread_id, reference_id);
  CREATE INDEX mentions_by_reference ON mentions (reference_id);

  -- The bot's questions, each with a card on a message, and what the person answered on it. One from
  -- before asks were kept may be answered in a message, and has no person or choice.
  CREATE TABLE asks (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    body TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    withdrawn_at TEXT,
    reason TEXT
  ) STRICT;
  CREATE INDEX asks_by_thread ON asks (thread_id);
  CREATE TABLE ask_answers (
    ask_id TEXT PRIMARY KEY REFERENCES asks (id),
    at TEXT NOT NULL,
    by TEXT,
    chosen TEXT NOT NULL,
    words TEXT,
    in_message TEXT REFERENCES messages (id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX ask_answers_by_time ON ask_answers (at);
  `,
  `
  -- How far each answer on a card has come. id is that of the ask or the approval request. begun_at
  -- is when the bot first posted about it. One from before this was kept has no stage.
  CREATE TABLE card_answers (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    at TEXT NOT NULL,
    stage TEXT CHECK (stage IN ('sent', 'delivered', 'waiting', 'reading')),
    delivered_at TEXT,
    waiting_at TEXT,
    reading_at TEXT,
    begun_at TEXT
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX card_answers_by_thread ON card_answers (thread_id);
  CREATE INDEX card_answers_by_message ON card_answers (message_id);
  INSERT INTO card_answers (id, thread_id, message_id, at, begun_at)
    SELECT id, thread_id, message_id, answered_at, answered_at FROM approval_requests
    WHERE answered_at IS NOT NULL
    UNION ALL
    SELECT a.id, a.thread_id, a.message_id, w.at, w.at FROM asks a
    JOIN ask_answers w ON w.ask_id = a.id WHERE w.in_message IS NULL;
  `,
  `
  -- Standing approvals were removed. Each that stood is ended here, by one more row as every change
  -- is, and nothing that was written before is touched. An action that was approved that way has no
  -- approval of its own, so it counts as taken back. The server writes the same records, which it
  -- knows by their reason, to the repository.
  INSERT INTO approval_log (record_id, approval, event, record, at)
    SELECT record_id, NULL, 'ended',
      json_set(record, '$.ended_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        '$.reason', 'standing approvals were removed'),
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM approval_log
    WHERE seq IN (SELECT max(seq) FROM approval_log WHERE approval IS NULL GROUP BY record_id)
      AND record ->> '$.type' = 'standing' AND record ->> '$.ended_at' IS NULL;
  WITH latest AS (
    SELECT record_id, record FROM approval_log
    WHERE seq IN (SELECT max(seq) FROM approval_log WHERE approval IS NULL GROUP BY record_id)
  ), taken AS MATERIALIZED (
    SELECT lower(hex(randomblob(10))) AS id, asked.record_id AS request,
      action.value ->> '$.id' AS action, standing.record ->> '$.ended_at' AS ended_at,
      coalesce(standing.record ->> '$.reason', 'the standing approval was ended') AS reason
    FROM latest asked
    JOIN json_each(asked.record, '$.actions') action
    JOIN latest standing ON standing.record_id = action.value ->> '$.standing'
    WHERE asked.record ->> '$.type' = 'request'
  )
  INSERT INTO approval_log (record_id, approval, event, record, at)
    SELECT id, request, 'withdrawn',
      json_object('id', id, 'type', 'withdrawal', 'approval', request, 'action', action,
        'withdrawn_at', ended_at, 'reason', reason),
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM taken;
  `,
  `
  -- Steps only the person can take, each with a card on a message. One can be answered more than once,
  -- and number counts the answers to it. day and until are of a later: until is when that day begins
  -- where the person is. The checks are what the bot found after a done.
  CREATE TABLE your_steps (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    body TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    withdrawn_at TEXT,
    reason TEXT
  ) STRICT;
  CREATE INDEX your_steps_by_thread ON your_steps (thread_id);
  CREATE TABLE your_step_answers (
    id TEXT PRIMARY KEY,
    step_id TEXT NOT NULL REFERENCES your_steps (id),
    number INTEGER NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    answer TEXT NOT NULL CHECK (answer IN ('done', 'cant', 'later')),
    words TEXT,
    value TEXT,
    day TEXT,
    until TEXT,
    checked_at TEXT,
    check_ok INTEGER,
    check_text TEXT,
    UNIQUE (step_id, number),
    CHECK ((until IS NULL) = (answer <> 'later') AND (day IS NULL) = (until IS NULL)),
    CHECK (checked_at IS NULL OR (answer = 'done' AND check_ok IN (0, 1) AND check_text IS NOT NULL))
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX your_step_answers_by_time ON your_step_answers (at);
  `,
  `
  -- What each setter called a thread. title stays what is shown: the person's, or else the bot's, or
  -- else the one from the first message. An icon of no characters is the person's wish for none.
  ALTER TABLE threads ADD COLUMN auto_title TEXT NOT NULL DEFAULT '';
  ALTER TABLE threads ADD COLUMN bot_title TEXT;
  ALTER TABLE threads ADD COLUMN person_title TEXT;
  ALTER TABLE threads ADD COLUMN bot_icon TEXT;
  ALTER TABLE threads ADD COLUMN person_icon TEXT;
  UPDATE threads SET auto_title = title;
  `,
  `
  -- Choices the bot made and wants confirmed, all on one card, and the person's answer to them. changed
  -- holds the numbers of those the person wants changed, each with their words or null.
  CREATE TABLE decisions (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    body TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    withdrawn_at TEXT,
    reason TEXT
  ) STRICT;
  CREATE INDEX decisions_by_thread ON decisions (thread_id);
  CREATE TABLE decision_answers (
    decisions_id TEXT PRIMARY KEY REFERENCES decisions (id),
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    changed TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX decision_answers_by_time ON decision_answers (at);
  `,
  `
  -- What the bot said it would do in a thread, each with a card on a message, and the person's nudges
  -- of it. ref is the key of the worker that does it. words are the outcome of one that is done and the
  -- reason of one that was dropped, and delivered_id is the message that delivered it.
  CREATE TABLE owed (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    what TEXT NOT NULL,
    waits_on TEXT,
    ref TEXT,
    at TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'done', 'dropped')),
    ended_at TEXT,
    words TEXT,
    delivered_id TEXT REFERENCES messages (id),
    CHECK ((state = 'open') = (ended_at IS NULL)),
    CHECK (state <> 'open' OR (words IS NULL AND delivered_id IS NULL)),
    CHECK (state <> 'done' OR words IS NOT NULL OR delivered_id IS NOT NULL),
    CHECK (state <> 'dropped' OR (words IS NOT NULL AND delivered_id IS NULL))
  ) STRICT;
  CREATE INDEX owed_by_message ON owed (message_id);
  CREATE INDEX owed_by_thread ON owed (thread_id, at);
  CREATE INDEX owed_open ON owed (at) WHERE state = 'open';
  CREATE TABLE owed_nudges (
    id TEXT PRIMARY KEY,
    owed_id TEXT NOT NULL REFERENCES owed (id),
    number INTEGER NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    UNIQUE (owed_id, number)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX owed_nudges_by_time ON owed_nudges (at);
  `,
  `
  -- Which record of the bot's a card is the face of. id is that of what the card names, such as a step
  -- for the person. closed_at is set when the record closed elsewhere while the card stood.
  CREATE TABLE record_links (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    sheet TEXT NOT NULL,
    record TEXT NOT NULL,
    title TEXT,
    url TEXT,
    closed_at TEXT,
    outcome TEXT
  ) STRICT;
  CREATE INDEX record_links_by_record ON record_links (sheet, record, seq);

  -- A mirror of what the bot last said needs the person, by sheet. Each telling replaces the sheet.
  -- since is when the Desk first heard of a record that has been in the list all along.
  CREATE TABLE told_sheets (sheet TEXT PRIMARY KEY, told_at TEXT NOT NULL) STRICT, WITHOUT ROWID;
  CREATE TABLE told_records (
    sheet TEXT NOT NULL REFERENCES told_sheets (sheet),
    id TEXT NOT NULL,
    place INTEGER NOT NULL,
    title TEXT NOT NULL,
    due TEXT,
    url TEXT,
    rank REAL,
    since TEXT NOT NULL,
    PRIMARY KEY (sheet, id)
  ) STRICT, WITHOUT ROWID;

  -- What the person marked as done there. number counts those of one record. settled: the bot has told
  -- of the sheet since it read this, so what it said then is its word on it.
  CREATE TABLE record_dones (
    id TEXT PRIMARY KEY,
    sheet TEXT NOT NULL,
    record TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT,
    number INTEGER NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    read_at TEXT,
    settled INTEGER NOT NULL DEFAULT 0 CHECK (settled IN (0, 1)),
    UNIQUE (sheet, record, number)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX record_dones_by_time ON record_dones (at);
  CREATE UNIQUE INDEX record_dones_open ON record_dones (sheet, record) WHERE settled = 0;
  `,
  `
  -- When the work in which the bot read this ended. From then on it was read, and is being read no
  -- more, also when the bot is at work on something else later. What was read before this was kept is so.
  ALTER TABLE messages ADD COLUMN read_ended_at TEXT;
  ALTER TABLE card_answers ADD COLUMN read_ended_at TEXT;
  ALTER TABLE record_dones ADD COLUMN read_ended_at TEXT;
  UPDATE messages SET read_ended_at = reading_at WHERE stage = 'reading';
  UPDATE card_answers SET read_ended_at = reading_at WHERE stage = 'reading';
  UPDATE record_dones SET read_ended_at = read_at WHERE read_at IS NOT NULL;
  CREATE INDEX messages_being_read ON messages (seq) WHERE stage = 'reading' AND read_ended_at IS NULL;
  CREATE INDEX card_answers_being_read ON card_answers (id)
    WHERE stage = 'reading' AND read_ended_at IS NULL;
  `,
  `
  -- A thread that is out of the chat list. All four are null on one that is not. archived_cursor is that
  -- of the change, and orders and pages the archived threads as cursor does the others.
  ALTER TABLE threads ADD COLUMN archived_at TEXT;
  ALTER TABLE threads ADD COLUMN archived_by TEXT CHECK (archived_by IN ('person', 'bot'));
  ALTER TABLE threads ADD COLUMN archived_reason TEXT;
  ALTER TABLE threads ADD COLUMN archived_cursor INTEGER;
  CREATE INDEX threads_archived ON threads (archived_cursor) WHERE archived_cursor IS NOT NULL;
  `,
  `
  -- Which thread a record of the bot's belongs to, and the message there. It is no part of the mirror, so
  -- that a telling which does not speak of it leaves it as it is.
  CREATE TABLE record_threads (
    sheet TEXT NOT NULL,
    record TEXT NOT NULL,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT REFERENCES messages (id),
    PRIMARY KEY (sheet, record)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX record_threads_by_thread ON record_threads (thread_id);
  -- A record that already had a card came from where that was posted.
  INSERT INTO record_threads (sheet, record, thread_id, message_id)
    SELECT sheet, record, thread_id, message_id FROM record_links
    WHERE seq IN (SELECT max(seq) FROM record_links GROUP BY sheet, record);

  -- The message of the person's that started a thread from a record, which had this title then.
  CREATE TABLE record_starts (
    message_id TEXT PRIMARY KEY REFERENCES messages (id),
    sheet TEXT NOT NULL,
    record TEXT NOT NULL,
    title TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- The bot's word that all is done in a thread, each with a card on a message, and what came of it. One
  -- that is neither answered nor withdrawn is open, and a thread has one of those at most.
  CREATE TABLE done_cards (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    body TEXT NOT NULL,
    at TEXT NOT NULL,
    answer TEXT CHECK (answer IN ('archived', 'not_yet')),
    answered_at TEXT,
    answered_by TEXT CHECK (answered_by IN ('person', 'bot')),
    words TEXT,
    withdrawn_at TEXT,
    reason TEXT,
    CHECK ((answer IS NULL) = (answered_at IS NULL) AND (answer IS NULL) = (answered_by IS NULL)),
    CHECK (answer IS NULL OR withdrawn_at IS NULL),
    CHECK (words IS NULL OR answer = 'not_yet')
  ) STRICT;
  CREATE UNIQUE INDEX done_cards_open ON done_cards (thread_id)
    WHERE answered_at IS NULL AND withdrawn_at IS NULL;
  CREATE INDEX done_cards_by_time ON done_cards (answered_at) WHERE answered_at IS NOT NULL;
  `,
  `
  -- The key of the pad a notice is about. Nothing else of a pad is in this store.
  ALTER TABLE changes ADD COLUMN pad TEXT;
  `,
  `
  -- Which worker is at which thing the bot owes. A link and no more: nothing follows from it. A card that
  -- named its worker by the harness's key has the one it was shown with. rev counts what changed of
  -- the workers.
  CREATE TABLE owed_workers (
    work_id TEXT NOT NULL REFERENCES work (id),
    owed_id TEXT NOT NULL REFERENCES owed (id),
    at TEXT NOT NULL,
    PRIMARY KEY (work_id, owed_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX owed_workers_by_owed ON owed_workers (owed_id);
  ALTER TABLE owed ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
  INSERT INTO owed_workers (work_id, owed_id, at)
    SELECT w.id, o.id, max(w.started_at, o.at) FROM owed o
    JOIN work w ON w.seq =
      (SELECT max(seq) FROM work WHERE ref = o.ref AND thread_id = o.thread_id);
  `,
  `
  -- A note of the person's on a Done. handed_at is when the bot first got the Done. A note that came
  -- before that is a part of it. One that came after has an id of its own, by which the bot gets it.
  ALTER TABLE record_dones ADD COLUMN handed_at TEXT;
  ALTER TABLE record_dones ADD COLUMN note TEXT;
  ALTER TABLE record_dones ADD COLUMN note_at TEXT;
  ALTER TABLE record_dones ADD COLUMN note_id TEXT;
  UPDATE record_dones SET handed_at = at;
  CREATE UNIQUE INDEX record_dones_by_note ON record_dones (note_id) WHERE note_id IS NOT NULL;
  `,
  `
  -- The mirror of the person's calendars. One row for each day and account: when it was last asked for
  -- and last read whole, how the latest reading went, and the version of each calendar's events. mark
  -- is a hash of the sign-in and the calendars, so that answers for others are known and dropped.
  CREATE TABLE calendar_days (
    account TEXT NOT NULL,
    date TEXT NOT NULL,
    mark TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    read_at TEXT,
    state TEXT NOT NULL CHECK (state IN ('read', 'incomplete')),
    etags TEXT NOT NULL,
    PRIMARY KEY (account, date)
  ) STRICT, WITHOUT ROWID;
  -- Its events. One that is on two days is here for each.
  CREATE TABLE calendar_events (
    account TEXT NOT NULL,
    date TEXT NOT NULL,
    calendar TEXT NOT NULL,
    id TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    all_day INTEGER NOT NULL CHECK (all_day IN (0, 1)),
    title TEXT NOT NULL,
    cancelled INTEGER NOT NULL CHECK (cancelled IN (0, 1)),
    series INTEGER NOT NULL CHECK (series IN (0, 1)),
    PRIMARY KEY (account, date, calendar, id)
  ) STRICT, WITHOUT ROWID;
  -- The day a notice is about.
  ALTER TABLE changes ADD COLUMN date TEXT;
  `,
  `
  -- The threads the bot started. The person started every other one. topic is the bot's key for what it is
  -- about, and the last two are what it grew out of. One from before this was kept has neither.
  CREATE TABLE bot_starts (
    thread_id TEXT PRIMARY KEY REFERENCES threads (id),
    at TEXT NOT NULL,
    topic TEXT,
    from_thread TEXT REFERENCES threads (id),
    from_message TEXT REFERENCES messages (id),
    CHECK (from_message IS NULL OR from_thread IS NOT NULL)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX bot_starts_by_time ON bot_starts (at);
  CREATE INDEX bot_starts_by_topic ON bot_starts (topic) WHERE topic IS NOT NULL;
  CREATE INDEX bot_starts_by_origin ON bot_starts (from_thread) WHERE from_thread IS NOT NULL;
  INSERT INTO bot_starts (thread_id, at)
    SELECT id, created_at FROM threads WHERE
      (SELECT author FROM messages WHERE thread_id = threads.id ORDER BY seq LIMIT 1) = 'bot';
  `,
  `
  -- When something the bot owes wakes by itself. Until then it waits for that time. It is null once it
  -- woke, was settled, or never had one. woke_at is when it last did, and wakes how often.
  ALTER TABLE owed ADD COLUMN wakes_at TEXT;
  ALTER TABLE owed ADD COLUMN woke_at TEXT;
  ALTER TABLE owed ADD COLUMN wakes INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX owed_scheduled ON owed (wakes_at) WHERE wakes_at IS NOT NULL;
  CREATE INDEX owed_woken ON owed (woke_at) WHERE woke_at IS NOT NULL;
  -- What the Desk itself says in a thread, each after a message. It is no message and is never unread.
  CREATE TABLE desk_lines (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL REFERENCES messages (id),
    at TEXT NOT NULL,
    text TEXT NOT NULL
  ) STRICT;
  CREATE INDEX desk_lines_by_message ON desk_lines (message_id);
  `,
  `
  -- What the person last saw of the pull request a step leads to: its latest commit, and the branch it
  -- goes into. Only the person's own requests write it. It is no longer theirs to merge when it differs.
  ALTER TABLE your_steps ADD COLUMN looked_head TEXT;
  ALTER TABLE your_steps ADD COLUMN looked_base TEXT;
  ALTER TABLE your_steps ADD COLUMN looked_at TEXT;
  ALTER TABLE your_steps ADD COLUMN looked_by TEXT;
  -- What was merged with an answer, as JSON. Null: the answer is no merge of the Desk's.
  ALTER TABLE your_step_answers ADD COLUMN merge TEXT;
  `,
  `
  -- The messages that carry lines of a pad: which pad, and the lines as JSON. unmarked are the lines that
  -- are still without their mark in the pad, as JSON. Null once they have it.
  CREATE TABLE message_pads (
    message_id TEXT PRIMARY KEY REFERENCES messages (id),
    pad TEXT NOT NULL,
    day TEXT NOT NULL,
    title TEXT,
    lines TEXT NOT NULL,
    unmarked TEXT
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX message_pads_unmarked ON message_pads (pad) WHERE unmarked IS NOT NULL;
  `,
  `
  -- Lines of the bot's that wait for a pad somebody is editing. Each goes once it is in the pad.
  CREATE TABLE pad_pending (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    pad TEXT NOT NULL,
    text TEXT NOT NULL,
    todo INTEGER NOT NULL CHECK (todo IN (0, 1)),
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX pad_pending_by_pad ON pad_pending (pad);
  `,
  `
  -- What says that an event is a meeting, and its join link. Who is in it is not kept. The mirror from
  -- before this has none of it, and its versions would have Google say that nothing is new, so it is
  -- dropped once and read again.
  DROP TABLE calendar_events;
  DELETE FROM calendar_days;
  CREATE TABLE calendar_events (
    account TEXT NOT NULL,
    date TEXT NOT NULL,
    calendar TEXT NOT NULL,
    id TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    all_day INTEGER NOT NULL CHECK (all_day IN (0, 1)),
    title TEXT NOT NULL,
    cancelled INTEGER NOT NULL CHECK (cancelled IN (0, 1)),
    series INTEGER NOT NULL CHECK (series IN (0, 1)),
    others INTEGER NOT NULL CHECK (others IN (0, 1)),
    declined INTEGER NOT NULL CHECK (declined IN (0, 1)),
    kind TEXT CHECK (kind IN ('focusTime', 'outOfOffice', 'workingLocation')),
    "join" TEXT,
    PRIMARY KEY (account, date, calendar, id)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- How the worker stands is worked out from reports that can come late or twice. told_at is when the
  -- last thing happened that counted, and ended_by who or what ended it. waits_on and waits are what it
  -- started itself and waits for, in words and as the harness's ids. session is the harness's own.
  ALTER TABLE work ADD COLUMN told_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE work ADD COLUMN ended_by TEXT
    CHECK (ended_by IN ('stop', 'gone', 'report', 'stopped', 'bot'));
  ALTER TABLE work ADD COLUMN waits_on TEXT;
  ALTER TABLE work ADD COLUMN waits TEXT;
  ALTER TABLE work ADD COLUMN more_at TEXT;
  ALTER TABLE work ADD COLUMN session TEXT;
  UPDATE work SET told_at = coalesce(ended_at, started_at);
  CREATE INDEX work_by_session ON work (session) WHERE ended_at IS NULL;
  `,
  `
  -- What the person did to records of the bot's, each until the bot's remote has it, and then for the bot
  -- to be told of. sets and before are fields of the contract. commit_id is its commit in the server's
  -- clone, and base what the remote had under it. problem says why it cannot be written. overruled is
  -- what the bot had written in the same fields meanwhile.
  CREATE TABLE record_acts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    author TEXT NOT NULL,
    contract TEXT NOT NULL,
    sheet TEXT NOT NULL,
    record TEXT NOT NULL,
    title TEXT NOT NULL,
    did TEXT NOT NULL,
    sets TEXT NOT NULL,
    before TEXT,
    base TEXT,
    commit_id TEXT,
    landed_at TEXT,
    problem TEXT,
    overruled TEXT NOT NULL DEFAULT '[]',
    restored INTEGER NOT NULL DEFAULT 0 CHECK (restored IN (0, 1))
  ) STRICT;
  CREATE INDEX record_acts_open ON record_acts (seq) WHERE landed_at IS NULL;
  CREATE INDEX record_acts_by_time ON record_acts (landed_at) WHERE landed_at IS NOT NULL;
  -- A Done that was written to the record. It is no item, because the act is one.
  ALTER TABLE record_dones ADD COLUMN act TEXT;
  `,
  `
  -- The pull requests and issues a worker named or opened, in the order they were found. One that was
  -- taken off keeps its row, so that the next report of the worker does not bring it back.
  CREATE TABLE work_references (
    work_id TEXT NOT NULL REFERENCES work (id),
    reference_id TEXT NOT NULL REFERENCES item_references (id),
    position INTEGER NOT NULL,
    removed_at TEXT,
    PRIMARY KEY (work_id, reference_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX work_references_by_reference ON work_references (reference_id);
  -- Where an item is shown: in the threads whose messages name it, and in those of its workers.
  CREATE VIEW reference_threads AS
    SELECT reference_id, thread_id FROM mentions
    UNION
    SELECT r.reference_id, w.thread_id FROM work_references r JOIN work w ON w.id = r.work_id
      WHERE r.removed_at IS NULL;
  -- The branch the worker works on, who said so, and since when. Its pull request is looked for until
  -- one was found.
  ALTER TABLE work ADD COLUMN repo TEXT;
  ALTER TABLE work ADD COLUMN branch TEXT;
  ALTER TABLE work ADD COLUMN branch_by TEXT CHECK (branch_by IN ('bot', 'harness'));
  ALTER TABLE work ADD COLUMN branch_at TEXT;
  ALTER TABLE work ADD COLUMN branch_found_at TEXT;
  CREATE INDEX work_by_branch ON work (ended_at)
    WHERE branch IS NOT NULL AND branch_found_at IS NULL;
  `,
  `
  -- What the person last saw of a pull request on its own card, as your_steps has it for the one that a
  -- step leads to. Only the person's own requests write it, and only that can be merged from there.
  ALTER TABLE item_references ADD COLUMN looked_head TEXT;
  ALTER TABLE item_references ADD COLUMN looked_base TEXT;
  ALTER TABLE item_references ADD COLUMN looked_at TEXT;
  ALTER TABLE item_references ADD COLUMN looked_by TEXT;
  `,
];
