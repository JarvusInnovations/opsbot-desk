---
status: done
depends: [owed-card, owes-chip, work-cards, archive-threads]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 44
---

# Plan: The workers of what the bot owes

## Scope

On the view of what the bot owes, the person cannot see which promises a worker is at, nor get to that worker. Link the two, and show the link on both cards and in the view.

In: the link and its commands, the lines on the card of what is owed, the chip on a row of the view, "For:" on the work card, and the drawer with more than one worker for a promise.

Out: anything that settles or drops a promise by itself when its worker ends. That stays with the bot.

## Implements

- `specs/model.md`: The workers of what is owed; Work; The drawer; What the bot owes, in all threads.
- `specs/architecture.md`: What the bot owes; the commands of work.

## Approach

1. A table of pairs. A promise that named its worker by the key keeps the one it was shown with, and the key from now on only makes links.
2. `work start --owed`, `work link` and `work unlink`. `owed list` and `work list` show the links.
3. Each card carries what it needs of the other, with the id of the card to go to. How a linked worker stands is logged for the message of the promise too.
4. The jump is that of the drawer. In the thread it is given to the cards by a context. From the view it is the address of the card.
5. The row of the view keeps its link over the whole of it, and the chip lies on top.

## Validation

- [x] `--owed` links at the start, `work link` and `work unlink` later, and an unknown or settled card or one in another thread is refused with its code, with nothing changed.
- [x] No end of a worker changes what is owed, whichever it is.
- [x] The open card has a line for each worker, with the live drawing while it runs, and the line leads to the worker's card and marks it.
- [x] The view has a chip on a row with workers, which leads to the running one or else the latest, and the rest of the row leads where it did.
- [x] The work card says what it is for, and leads there.
- [x] All of it follows the feed without a reload.
- [x] A jump into an archived thread leaves it archived.
- [x] A backup holds the links, and a store from the version before opens in place.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide, and rests with reduced motion.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **A bot can forget `--owed`.** Nothing is wrong then, and the view says nothing of the worker. The skill makes it the habit.

## Notes

- A promise could already name one worker, by the key. That was looked up each time. It is a link now like any other, made once both are in the thread, so there is one way to ask who is at what.
- An older copy of a card is known by a number that goes up. A link that is taken away leaves less on the card, so both cards count their changes of links too.
- On the view the control lies at the end of the row, under the age, so that a tap in the middle of the row still opens what is owed.

## Follow-ups

- None.
