---
status: done
depends: [records-in-the-list]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 42
---

# Plan: A record and its thread

## Scope

A task in the list says what the person has to do and not where it was talked about. A row now leads to its thread, and one that has none can start one.

In: an optional link from a record to a thread and a message; the row that leads there; starting a thread from a row; the records of a thread in its drawer; a record named in a message; the commands for the bot.

Out: linking by the person from inside a thread; more than one thread for a record; the same for the Desk's own structure records (plan `structure`).

## Implements

- `specs/model.md`: A record and its thread; what it changes in Records without a card, in The drawer and in What needs the person, in all threads.
- `specs/architecture.md`: Records of the bot's own.

## Approach

1. The link is a table of its own by sheet and id. The mirror is replaced at each telling, and the link has to outlive that. A second table says which record a message started a thread from.
2. `records sync` takes `thread` and `message` for each record. What cannot be used is left out and named in the answer. `record link` and `record unlink` change one. A card posted for a record links it when nothing else did.
3. `POST /api/threads` takes a record. Thread, message and link are one transaction. The inbox gives the record with the message, and the heartbeat script puts it on the item.
4. `GET /api/threads/:thread/records` answers for the drawer and for the names in the messages. The page asks again when it asks for the open items, and at each notice about records.
5. The row is a link where there is a thread. The thread that is about to be started is a view with an address of its own and a draft of its own, so it is in nobody's way.

## Validation

- [x] `records sync` takes the two fields. A thread or a message that is not there is left out with a note, and the rest is taken.
- [x] A link outlives a telling without the field, and goes with an explicit `null`.
- [x] `record link`, `record unlink` and `records list` work, and a card links its record when it has no link.
- [x] A row with a thread opens it at the message, which is marked. One without can start one, and the message can be changed first.
- [x] The bot's item for that message names the record and says what to do.
- [x] The drawer lists the records of the thread, with Done. A record named in a message shows its title and how it stands.
- [x] A backup holds the links, and a store from the version before opens in place.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The bot may not write the link onto its record.** The Desk keeps it all the same, until its data is lost.

## Notes

- What a telling leaves out says nothing of a link, however it was made. One rule for all links is easier to keep than one for those the Desk made.
- The address of a row's message is `?at=`, and not the `?m=` of a search, because the mark of a row goes after a moment and that of a search stays.
- A row has room for one control beside Done on a phone. Where there would be two, both are in a menu.
- A record that had a card before this is linked to that card by the migration.
- The thread and when it is due are on the second line of a row, so the row is as high as one with a date was before.
- The two fields come to the bot on the item of a message, so the installed heartbeat script has to be renewed. An older one goes on working and does not say which record a thread was started from.

## Follow-ups

- None planned: linking a record from inside a thread by the person.
