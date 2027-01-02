---
status: done
depends: [owed-card, owes-chip, archive-threads, done-card]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 56
---

# Plan: A promise that waits for its time

## Scope

An owed card that means "not before Monday" has no date. Only the reminder that it is still owed brings it back, too early and again and again, and nothing happens at the time itself. Give the card a time at which it wakes, by itself and once.

In: the time on the card and its commands, what is scheduled out of every count and reminder, the wake with its item, the due script for a bot that sleeps, the thread back from the archive with a line that says why, and the section "Scheduled" in the view of what the bot owes.

Out: a promise that comes again and again, which is a routine of the kit's. A time the person sets or moves. Snoozing anything else, which is in `structure`.

## Implements

- `specs/model.md`: Owed, with *Scheduled*; what brings a thread back from the archive; what is open; the chip and the view of what the bot owes.
- `specs/architecture.md`: What the bot owes, and the due script, under *Joining the bot's loop*.

## Approach

1. Three columns on `owed`: the time to come, when it last woke, and how often. Waking takes the time away in the same transaction, so "has it woken" is never a second question. `cards.ts` says that a scheduled one is not open, and both sides use that.
2. The store reads the time, because only the server knows the Desk's zone. It is kept as a moment and given out with the zone's offset.
3. One look each second at an index with almost nothing in it, and no timer for each card. A host that slept, a clock that was set and a server that was down are then all the same case.
4. The wake goes the way of a nudge: a line in the wake file, a notice, a route for the heartbeat script. The due script is the kit's own extension point for the sleep, and no second way to wake.
5. The line in the conversation is a row that hangs on a message. A third kind of author would have to be known everywhere a message is.

## Validation

- [x] The time is set with a post, by itself and later, moved and cleared. One in the past is refused, and then nothing is posted.
- [x] 8:00 am stays 8:00 am across a change of the clocks, and a time that is skipped or comes twice has one meaning.
- [x] Until its time a card is in no count, is never stale and gives the loop nothing. A nudge works as before.
- [x] At the time it wakes once, and once after the server was down. Another start wakes nothing again.
- [x] The item has the card, its words, its thread and a `reply` that a post takes, and says that its time has come.
- [x] The thread comes back from the archive, unread as before, with its line. One that was not archived gets no line and keeps its place.
- [x] Settling and dropping cancel it. Archiving and a card that says that all is done do not.
- [x] The due script prints each time, the next first, and fails when the Desk does not answer.
- [x] The view has "Scheduled" under what is owed now, by time, in light and dark, at 390 and 1440 wide. A wake moves the row on an open page.
- [x] A store from the version before opens in place.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The bot has to take the new scripts.** With an older heartbeat script the card wakes on the page, and the loop first hears of it as stale. Without the due script a bot that sleeps is woken by the wake file alone. `status` says that they differ.

## Notes

- The reminders after a wake count from the wake. Counted from the promise, the card would be days overdue at the moment it woke, and give a second item beside the first. Their keys then have the wake in them, because the loop may have seen the plain ones.
- A scheduled card is left out of the thread's drawer, as a step that was put off is. It does not keep the thread from being done or archived.
- While all is scheduled, the chip in the header stays without a number. Without it there would be no way to the view.
- A thread that a wake brings back goes to the top of the list, and no other is moved.
- Tried by hand with the kit's own core in a scratch repository: it sleeps with the card's time as the end of the sleep, and does not go to sleep shortly before it.

## Follow-ups

- None.
