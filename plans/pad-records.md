---
status: planned
depends: []
specs:
  - specs/pads.md
  - specs/architecture.md
---

# Plan: Pad records

## Scope

A pad can be read, saved and locked through the server, and is a record in the bot's repository. No screen yet.

In: the two sheets and their definitions; the setting for the bot's repository and the one for the time zone; reading a pad; saving with the version it was based on; the lock with its live state; the days that have notes; the open todos of all pads; pads in the answer of search; the notices in the feed, which the heartbeat script passes over; the bot's read commands; pads off on a server that is set apart.

Out: every screen (plan `pad-editor`); Send to the bot (plan `pad-send`); making an event pad from an event and following it (plan `event-pads`), though the event sheet and its fields are made here; the bot adding lines (plan `pad-bot-lines`).

`pad-editor` builds against the contract below and can start at the same time. A change to the contract is made here first, in a commit of its own.

## Implements

- `specs/pads.md`: Where pads are kept; Saving, all but the bar; One device at a time, the server's part; The bot and the pads, all but adding lines; the server's part of Search and of Open todos.
- `specs/architecture.md`: *Stores*, pads as structure; the heartbeat row's exception.

## The contract

Every route is for the person alone, under the guards every route has. A pad is named by its key: `day:2027-03-14`, or `event:<id>`.

| Route | It does |
| --- | --- |
| `GET /api/pads/:key` | `{pad: {key, kind, date?, event?, body, version, lines, open_todos, saved_at}, lock}`. A pad with no record has `version: null` and an empty body |
| `PUT /api/pads/:key` | Takes `{body, base, device}`, where `base` is the version the text was based on, or `null`. Answers `{version, lines, open_todos, saved_at}`. `409 stale_version` with the current version, and `423 lock_lost` with the lock, change nothing. The first save of an event pad also takes `event: {calendar, event, start, title}` |
| `POST /api/pads/:key/lock` | Takes `{device, take?}`. Takes the lock, or renews it for the device that holds it. `423` with the lock when another holds it and `take` is not set |
| `DELETE /api/pads/:key/lock` | Gives it up. Takes `{device}` |
| `GET /api/pads/days?from=&to=` | `{days: [...]}`: the days in the range whose pad has a line with text. At most 400 days |
| `GET /api/pads/todos` | `{todos: [{key, kind, day, title?, line, depth, text}]}`, the newest day first, then in the order of the pad |
| `GET /api/search` | Its hits gain `{kind: "pad", key, day, title?, line, text}` beside those of messages |

- `lock` is `{device, name, mine, until}` or `null`. `device` is an id the page makes once and keeps. `name` is worked out by the server from the request: "Chrome on Mac".
- `version` is the id git has for the record's file as it is stored.
- The feed has `pad.saved` and `pad.lock`, each with the pad's key and nothing else.
- The bot's side has `GET /api/bot/pads/:key`, `GET /api/bot/pads?from=&to=` and `GET /api/bot/pads/todos`, with the same shapes and no lock.

## Approach

1. **The repository.** `DESK_PADS_REPO` names the bot's checkout. Without it every route answers that pads are off, and so does the health answer. With the settings that set the server apart it is refused at start, with the reason. `DESK_TIME_ZONE` is an IANA name, and the host's zone when not set.
2. **The sheets.** `pad-days` and `pad-events`, as Markdown with `normalize = false`, at `pads/days/${{ date: YYYY/MM }}/${{ date }}` and `pads/events/${{ first_start: YYYY/MM }}/${{ id }}`. The server commits a sheet's definition when it is missing, as it does for the approval sheets. A module of its own beside `server/src/structure.ts` is the only one that opens this repository.
3. **The default branch.** gitsheets writes to the ref and not to checked-out files. After each commit the server brings the files under `pads/` in the bot's checkout up to the commit, and its index with them, so that the bot's next commit does not take a save back. It does so only when the checkout is on that branch, and waits for git's own lock.
4. **A save** counts `lines` and `open_todos`, checks the lock and the base version, and writes one commit: `pads: <day or event title> (<n> lines)`, with the person as author and the Desk as committer. The same body as before is no commit.
5. **The lock** is in the server's memory, by key: the device, when it was last renewed, 2 minutes to live. A notice goes out when it is taken, given up, taken over or has ended.
6. **The heartbeat script** passes over `pad.saved` and `pad.lock`. The server writes no line to the wake file for either and pushes nothing.
7. **The skill** gains `pads read <day or event>`, `pads list --from --to` and `pads todos`, and says when each may be used: on the person's word, or in a routine whose definition says it reads pads.

## Files

- New: `server/src/pads.ts` (the repository, the sheets, a save), `server/src/pad-lock.ts`, `server/src/routes/pads.ts`, `server/test/pads.test.ts`.
- Changed: `server/src/config.ts`, `server/src/app.ts`, `server/src/live.ts`, `server/src/routes/bot.ts`, `server/src/routes/threads.ts` (search), `server/src/routes/schemas.ts`, `server/src/separation.ts`, `skills/opsbot-desk/scripts/opsbot-desk.mjs`, `skills/opsbot-desk/templates/heartbeat.d/24-desk`, `skills/opsbot-desk/SKILL.md`, `server/test/skill.test.ts`, `README.md` (settings).

## Validation

- [ ] A first save makes the record at its path with the fields of the spec, and the body is byte for byte what was sent.
- [ ] Each save is one commit with the person as author and the message of the spec. A save of the same body is none.
- [ ] A save based on an older version is refused with `stale_version`, and one without the lock with `lock_lost`. Neither changes the repository.
- [ ] A pad emptied again keeps its record, and its day is no longer among the days that have notes.
- [ ] The lock ends 2 minutes after it was last renewed, can be taken over with `take`, and every change of it is a notice.
- [ ] After a save, a commit the bot makes in its checkout does not undo the save, and the file in the checkout has the saved text.
- [ ] A save wakes nothing: no line in the wake file, no check item from the heartbeat script, no push.
- [ ] The open todos of day and event pads are listed newest day first, and search finds a word in a pad and says which pad.
- [ ] `pads read`, `pads list` and `pads todos` print what was saved last.
- [ ] Without `DESK_PADS_REPO`, and on a server that is set apart, the routes and the health answer say that pads are off and why.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The bot's checkout is not ours.** Step 3 writes to its files and its index while the bot may be using git. If that cannot be made safe, the records need a branch of their own, and that is a change of the spec to bring to the design lead before building on.
- **Many small commits on the bot's default branch.** The countdown keeps them to one for each pause. Watch what a morning of notes does to the kit's sync.
- **Search over files.** The Desk's search is the conversation store's. Pads are read from the repository for each search until that is too slow.

## Notes

## Follow-ups
