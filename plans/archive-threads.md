---
status: in-progress
depends: [thread-title-and-icon, owes-chip]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Archived threads

## Scope

The person puts a chat they are done with out of the list, finds it again, and it comes back by itself when something new happens in it.

In: archiving and moving back for the person and the bot, the view of archived threads, the mark and the filter in search, and the commands.

Out: archiving several at once, archiving by itself after some time, and a gesture on a row. The list has none so far.

## Implements

- `specs/model.md`: Archived threads.
- `specs/architecture.md`: Joining the bot's loop, the archive command; Live updates.
- `design/README.md`: the menu of a chat, a chat that is being archived, the mark of an archived one.

## Approach

1. Store: one migration adds columns to `threads`: when, by whom, the reason, and the cursor of the change, which orders and pages the archived list as `cursor` does the chat list.
2. What brings a thread back is in two places that everything goes through: where a message is written, and where an answer on a card is recorded.
3. What is open is counted from the numbers the row of a thread already has, so the question before archiving needs no request.
4. The person's archiving is held on the page for the time to undo, as an answer is.
5. One small menu is on each row and in the header. The header had none.
6. The view uses the frame of "Needs you": beside the list or over it, with Back returning to it as it was left.

## Validation

- [ ] Archive, move back, and each row of the table of what brings a thread back and what does not.
- [ ] What is open in an archived thread still counts under Needs you and on the chip, and its row opens the thread.
- [ ] Search finds and marks archived threads, and the filter leaves them out.
- [ ] A store from before has no archived thread, and a backup brings back which were.
- [ ] The bot is refused where something is open, and its list still shows such a thread.
- [ ] Undo, the question before archiving, the view and the mark work by keyboard and by touch, at 390 and 1440 wide, in light and dark.
- [ ] Every open page follows without a reload.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

## Follow-ups

- None.
