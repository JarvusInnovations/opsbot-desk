---
status: done
depends: [pad-records, pad-send]
specs:
  - specs/pads.md
pr: 65
---

# Plan: The bot adds lines to a pad

## Scope

When the person asks for it, or a routine of the bot's says so, the bot adds lines to one pad, and they are marked as the bot's.

In: the skill's command; the server adding lines at once when no device holds the lock; lines that wait while one does; the mark.

Out: the bot changing or removing a line; the bot writing without being asked and without a routine that says so, which is a rule of the skill and of the rule card and no boundary.

The editor shows the mark as a tag from `pad-editor` on. Until then it shows as the text it is.

## Implements

- `specs/pads.md`: The bot and the pads, adding lines.

## Approach

1. **The command**, `pads add <day or event> --line <text>`, repeated for several, with `--todo` for an open todo. The skill says it is used only when the person asked for that pad in words, or in a routine whose own definition says that it adds lines there.
2. **The server** puts ` ^bot` at the end of each line and adds them at the end of the pad.
3. **With the lock free** that is a commit at once, with the bot as author, and a `pad.saved` notice.
4. **With the lock held** the lines go into a table of the conversation store, by pad. The next save of that pad takes them in, in the same commit, and the answer to the save has the new body so the editor shows them. `pad-send` built that way for an answer to bring more than was sent, which is why this comes after it. When the lock ends with no save, the server adds them then.
5. **Lines that wait survive a restart**, and are in a backup.
6. **The person can take the mark off** a line, from the menu of the line (from `pad-editor`, which shows the mark and does not let it be typed in).

## Files

- New: `server/src/store/pad-pending.ts`, `server/test/pad-bot-lines.test.ts`.
- Changed: `server/src/pads.ts`, `server/src/pad-lock.ts`, `server/src/routes/bot.ts`, `server/src/store/schema.ts`, `skills/opsbot-desk/scripts/opsbot-desk.mjs`, `skills/opsbot-desk/SKILL.md`, `client/src/lib/pads.ts` (a save's answer can bring a new body).

## Validation

- [x] With no device on the pad, `pads add` makes one commit by the bot, and each new line ends in ` ^bot` at the end of the pad.
- [x] While a device holds the lock, nothing is written. The person's next save has their text and then the bot's lines, in one commit, and the editor shows them.
- [x] When that lock ends with nothing saved, the lines are added then.
- [x] Lines that wait are still there after the server restarts.
- [x] No line of the person's is changed or removed.
- [x] Adding lines wakes nothing and pushes nothing.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **A save that brings more than was sent.** The version the editor holds after it must be the one of the body with the bot's lines, or its next save is refused.

## Notes

- **Lines that come while the page has unsaved words are taken in, and no longer make the pad stale.** The lock is taken at the first letter, so the bot can add lines in the moment before. A page whose pad changed only by what the server puts in itself goes on from the new version. That also covers a restart of the server while somebody types.
- **The author of the bot's commit** is the bot's name from `DESK_BOT_NAME`, with the address `bot@localhost`.
- The command gives every line of one call the same kind. Bullets and todos together are two calls.
- The server refuses lines for the pad of an event without a record, because only the person's first save says which event it is.
- Should the server end between the commit and taking the lines off the list of those that wait, they are added twice. The two are next to each other, and the person can remove a line.

## Follow-ups

None.
