---
status: done
depends: []
specs:
  - specs/pads.md
  - specs/architecture.md
pr: 39
---

# Plan: Pad records

## Scope

A pad can be read, saved and locked through the server, and is a record on a branch of its own in the bot's repository. No screen yet.

In: the two sheets and their definitions; the settings for the bot's repository, the branch and the time zone; making that branch; the script that pushes it at the close of a cycle; reading a pad; saving with the version it was based on; the lock with its live state; the days that have notes; the open todos of all pads; pads in the answer of search; the notices in the feed, which the heartbeat script passes over; the bot's read commands; pads off on a server that is set apart.

Out: every screen (plan `pad-editor`); Send to the bot (plan `pad-send`); making an event pad from an event and following it (plan `event-pads`), though the event sheet and its fields are made here; the bot adding lines (plan `pad-bot-lines`).

`pad-editor` builds against the contract below and can start at the same time. A change to the contract is made here first, in a commit of its own.

## Implements

- `specs/pads.md`: Where pads are kept; Saving, all but the bar; One device at a time, the server's part; The bot and the pads, all but adding lines; the server's part of Search and of Open todos.
- `specs/architecture.md`: *Stores*, pads as structure; the heartbeat row's exception; the cycle end row's push.

## The contract

Every route is for the person alone, under the guards every route has. A pad is named by its key: `day:2027-03-14`, or `event:<id>`.

| Route | It does |
| --- | --- |
| `GET /api/pads/:key?device=` | `{pad: {key, kind, day, date?, event?, body, version, lines, open_todos, saved_at}, lock}`. A pad with no record has `version: null`, `saved_at: null` and an empty body. `device` is who asks, and without it no lock is `mine` |
| `PUT /api/pads/:key` | Takes `{body, base, device}`, where `base` is the version the text was based on, or `null`. Answers `{version, lines, open_todos, saved_at}`. `409 stale_version` with the current `version`, and `423 lock_lost` with the `lock`, change nothing. The first save of an event pad also takes `event: {calendar, event, start, title}`, and is refused without it |
| `POST /api/pads/:key/lock` | Takes `{device, take?}`. Takes the lock, or renews it for the device that holds it, and answers `{lock}`. `423 locked` with the `lock` when another holds it and `take` is not set |
| `DELETE /api/pads/:key/lock` | Gives it up. Takes `{device}`. `204`, also when that device does not hold it |
| `GET /api/pads/days?from=&to=` | `{days: [...]}`: the days in the range whose pad has a line with text, the earliest first. At most 400 days |
| `GET /api/pads/todos` | `{todos: [{key, kind, day, title?, line, depth, text}]}`, the newest day first, then in the order of the pad |
| `GET /api/search` | Each hit has a `kind`: `message` on those there were, and the new `{kind: "pad", key, day, title?, line, text}`. They come after the messages, the newest day first, 30 at most. `line` is null, and `text` empty, where only the title of the event was found |
| `GET /api/me` | Has `pads: {on, wanted, why, branch, time_zone}`. `why` says in one sentence why they are off |

- `lock` is `{device, name, mine, until}` or `null`. `device` is an id the page makes once and keeps, 16 to 64 letters, digits and `-`. `name` is worked out by the server from the request: "Chrome on Mac".
- A save needs the lock. It is not held after a restart of the server or 2 minutes of quiet, so `lock_lost` can come with `lock: null`: the page then takes it again and saves, and `base` still keeps it from writing over anything.
- `version` is the id git has for the record's file as it is stored.
- `body` has no line break at either end. One that is sent is taken off. Everything else is kept as it is, at most 100,000 characters.
- `line` counts from 1, and `depth` from 0. `text` is what stands after the bullet and the box, marks at its end included.
- `day` is the day that shows the pad: its own, or the day of the event's `start` in the Desk's time zone. It is null for an event pad with no record. `event` is `{calendar, event, first_start, start, title, cancelled?}`.
- Where pads are off, every route here answers `409 pads_off` with the reason, and search finds no pads.
- The feed has `pad.saved` and `pad.lock`, each with the pad's key as `subjects.pad` and nothing else.
- The bot's side has `GET /api/bot/pads/:key`, `GET /api/bot/pads/todos` and `GET /api/bot/pads?from=&to=`, with the same shapes and no lock. The last is `{pads: [...]}`: day pads and event pads of those days that have a record, whole, the earliest day first. `GET /api/bot/health` has the same `pads` as `/api/me`.

## Approach

1. **The repository.** `DESK_PADS_REPO` names the bot's checkout. Without it every route answers that pads are off, and so does the health answer. With the settings that set the server apart it is refused at start, with the reason. `DESK_PADS_BRANCH` is the branch, `desk/pads` when not set. `DESK_TIME_ZONE` is an IANA name, and the host's zone when not set.
2. **The sheets.** `pad-days` and `pad-events`, as Markdown with `normalize = false`, at `pads/days/${{ date: YYYY/MM }}/${{ date }}` and `pads/events/${{ first_start: YYYY/MM }}/${{ id }}`. The server commits a sheet's definition when it is missing, as it does for the approval sheets. A module of its own beside `server/src/structure.ts` is the only one that opens this repository.
3. **The branch.** gitsheets writes to the ref and not to checked-out files, so a branch that nobody checks out needs no more than that. On first use the server makes it with no parent, with the definitions of the two sheets as its first commit. Where only the remote has it, as on a new host, the local one starts from there. A branch of that name that holds something else, or that is checked out, turns pads off with the reason.
4. **A save** counts `lines` and `open_todos`, checks the lock and the base version, and writes one commit: `pads: <day or event title> (<n> lines)`, with the person as author and the Desk as committer. The same body as before is no commit.
5. **The lock** is in the server's memory, by key: the device, when it was last renewed, 2 minutes to live. A notice goes out when it is taken, given up, taken over or has ended.
6. **The push** is a script of its own for `cycle.d/end`, which `install` copies. It pushes that branch to `origin` when it has something new, gives up after a minute, and never fails the cycle. A failure is one line of output, and is not said again until a push has worked or fails for another reason. `status` says it for as long as it is so.
7. **The heartbeat script** passes over `pad.saved` and `pad.lock`. The server writes no line to the wake file for either and pushes nothing.
8. **The skill** gains `pads read <day or event>`, `pads list --from --to` and `pads todos`, and says when each may be used: on the person's word, or in a routine whose definition says it reads pads.

## Files

- New: `server/src/pads.ts` (the repository, the sheets, a save), `server/src/pad-lock.ts`, `server/src/routes/pads.ts`, `server/test/pads.test.ts`, `skills/opsbot-desk/scripts/pads-push.mjs`, `skills/opsbot-desk/templates/cycle.d/end/90-desk-pads`.
- Changed: `server/src/config.ts`, `server/src/app.ts`, `server/src/live.ts`, `server/src/routes/bot.ts`, `server/src/routes/threads.ts` (search), `server/src/routes/schemas.ts`, `server/src/separation.ts`, `skills/opsbot-desk/scripts/opsbot-desk.mjs`, `skills/opsbot-desk/templates/heartbeat.d/24-desk`, `skills/opsbot-desk/SKILL.md`, `server/test/skill.test.ts`, `README.md` (settings).

## Validation

- [x] A first save makes the record at its path with the fields of the spec, and the body is byte for byte what was sent.
- [x] Each save is one commit with the person as author and the message of the spec. A save of the same body is none.
- [x] A save based on an older version is refused with `stale_version`, and one without the lock with `lock_lost`. Neither changes the repository.
- [x] A pad emptied again keeps its record, and its day is no longer among the days that have notes.
- [x] The lock ends 2 minutes after it was last renewed, can be taken over with `take`, and every change of it is a notice.
- [x] The first save makes the branch, with no history in common with the default branch and nothing on it but the two sheets and their definitions.
- [x] After saves, the bot's checked-out branch, files and index are as they were, and a commit the bot makes there does not undo a save.
- [x] The installed script pushes the branch at the close of a cycle. A push that fails is said once and tried again at the next one, and the cycle goes on.
- [x] A save wakes nothing: no line in the wake file, no check item from the heartbeat script, no push.
- [x] The open todos of day and event pads are listed newest day first, and search finds a word in a pad and says which pad.
- [x] `pads read`, `pads list` and `pads todos` print what was saved last.
- [x] Without `DESK_PADS_REPO`, and on a server that is set apart, the routes and the health answer say that pads are off and why.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The name of the branch.** Git cannot have both `desk` and `desk/pads`, so a repository that has a branch `desk` needs another name in the setting.
- **Search over files.** The Desk's search is the conversation store's. Pads are read from the repository for each search until that is too slow.

## Notes

- gitsheets calls a branch like this headless. It refuses to start one that only the remote has, so the server makes the local branch from the remote's before it opens the repository.
- A date in the path of a record has to be a string in gitsheets, so `date` is written with quotes.
- The folder of an event pad is the month of its first start in UTC, because gitsheets reads a time that way. The day that shows the pad is worked out in the Desk's time zone. The two can differ at the end of a month, and nothing finds a pad by its folder.
- The lock is in memory, as the spec says, so this plan adds no table. The store gained one column: the pad a notice is about. A backup has nothing else of pads in it.
- A save does not renew the lock. Only the page does, at a keystroke.
- A tablet whose browser says that it is a Mac is called a Mac.
- The page leaves pads out of what search found until it has a screen to lead to.

## Follow-ups

- Plan `event-pads`: the server checks the id of a new event pad against the event it is sent. Here it only checks its form.
- Plan `pad-editor`: pads among the hits of search, which the page leaves out now.
