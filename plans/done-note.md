---
status: in-progress
depends: [records-in-the-list, record-thread-link]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: A note on a Done

## Scope

The person closes a task in their list and wants to say something about it, without starting a thread. Give the Done an optional note that reaches the bot and ends up on its record.

In: the note while a Done is held, Done with a note in the menu of a row, the note that follows a Done the bot already has, the two items of the loop, and the row at rest. In the list, in the full view and in the drawer of a thread.

Out: a note without a Done, changing a note, and a note on the card of a step, which has words of its own.

## Implements

- `specs/model.md`: A note on a Done; what it changes in Records without a card.
- `specs/architecture.md`: Records of the bot's own.

## Approach

1. The note is on the row of the Done, with when the bot first got that Done. A note after that gets an id of its own.
2. The Done takes a note, and a second route puts one on a Done. That one decides whether it is a part of the Done or follows it.
3. The heartbeat script prints the note on the item of the Done, or as an item with `:note` at the end of the key. The waker makes the same key.
4. The page holds the note with the Done. The field is a part of the page's state by record, so the same field is in every place where the record is.

## Validation

- [ ] One tap still marks a record as done, with the same time to undo. Add a note is there for that time only.
- [ ] A note saved in that time goes with the Done. One saved after it follows, and neither is lost when the record is closed meanwhile.
- [ ] Done with a note marks and notes together.
- [ ] The item has `note` and the words in its text, and `next` says to write it onto the record.
- [ ] At most 500 characters, one line, nothing hidden. The page says what is wrong before anything is sent.
- [ ] The row shows the note until the next telling takes it away.
- [ ] No thread is made and nothing is posted.
- [ ] A backup holds the notes, and a store from the version before opens in place.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **An installed heartbeat script from before this says nothing of notes.** The pieces have to be installed again with the update.

## Notes

## Follow-ups
