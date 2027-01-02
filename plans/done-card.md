---
status: in-progress
depends: [archive-threads, your-step-card, owed-card]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: A card that says all is done

## Scope

The bot says that everything a thread set out to do is complete, and the person archives the thread with one tap on that card.

In: the card with its two answers, the mark on the thread's row, what withdraws the card, the two commands, the items of the loop, and the habit in the skill.

Out: archiving several threads at once, and a reminder of a card that is not answered. It is an offer.

## Implements

- `specs/model.md`: All done; Ready to archive, in the chat list; What is open in a thread; Archived threads.
- `specs/architecture.md`: All done, and the done command, under *Joining the bot's loop*.
- `design/README.md`: the card and the mark.

## Approach

1. One table holds the card and its answer, with a unique index for the one that is open in a thread.
2. `cards.ts` says that it is never open, so the drawer, the numbers and Needs you leave it out without a change.
3. The guard of the bot's archiving is used for the card too, at the end of the post that carries it.
4. What withdraws it is called where each thing is written: a message of the person's, an answer on a card, a post with a card that is open, a promise without a message, a worker, and a failed check.
5. Archive on the card is the archiving the page has, held in the place of the card's controls. The server answers the card when it archives the thread.

## Validation

- [ ] The card is refused while anything is open, and a second one is refused.
- [ ] Each thing that makes it untrue withdraws it, and a plain message of the bot's does not.
- [ ] It counts nowhere as something that needs the person.
- [ ] Archiving by any route answers it, and the bot hears of it without a `reply`.
- [ ] Not yet reaches the bot with the words, and has stages.
- [ ] The row says Ready to archive, and follows without a reload.
- [ ] A store from before is brought up to date, and a backup brings the cards back.
- [ ] Undo, focus and the two answers work by keyboard and by touch, at 390 and 1440 wide, in light and dark.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- A heartbeat script from before this does not ask for these answers, so a Not yet reaches the bot only once the installed script is the new one.

## Notes

## Follow-ups

- None.
