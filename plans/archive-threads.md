---
status: done
depends: [thread-title-and-icon, owes-chip, reading-ends]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 41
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

- [x] Archive, move back, and each row of the table of what brings a thread back and what does not.
- [x] What is open in an archived thread still counts under Needs you and on the chip, and its row opens the thread.
- [x] Search finds and marks archived threads, and the filter leaves them out.
- [x] A store from before has no archived thread, and a backup brings back which were.
- [x] The bot is refused where something is open, and its list still shows such a thread.
- [x] Undo, the question before archiving, the view and the mark work by keyboard and by touch, at 390 and 1440 wide, in light and dark.
- [x] Every open page follows without a reload.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- The server refuses the bot where something is open, and does not leave it to the skill alone. It does not refuse the person, who was asked on the page.
- What the person chose to archive is refused when a message landed since. Without that, archiving would mark as read what nobody had seen.
- The first live step of new work brings a chat back, because the person must be able to see and stop it. One more step of work that was going on when they archived it does not, or the chat would be back a second later.
- A nudge counts as an answer: who asks for something there is not done.
- The bot's list now has older chats where the bot owes something as well. It had only those that need the person or have a worker.
- The test of the waker no longer depends on how fast the host is: the stand-in for the core works until it is let go.

## Follow-ups

- None.
