---
status: planned
depends: [day-order]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: One Snooze

## Scope

Any item in the path can be put down until a time, and comes back by itself. The two narrow forms that are built become this one.

In: Snooze on the current item and on a row of Then and of the view, for every kind of card that needs the person and for a record without one; the times; the Snoozed shelf on the front page with Wake now; the warning before a deadline; Later on a step as the same control; one clock in the server for a snooze and for a promise of the bot's that wakes; what the bot is told.

Out: Snooze until an event, which is not planned (`specs/model.md`, *Not planned*); a snooze of what the bot owes by the person; any change to what is pushed.

## Implements

- `specs/model.md`: Snooze; what changes in Your step (Later), in What is open in a thread and in What needs the person, in all threads.
- `specs/architecture.md`: what the heartbeat script reports of a snooze.
- `specs/principles.md`: 5.

## Approach

1. **One table** of snoozes by item: a card by its id, a record by its sheet and id, with the moment it returns. `cards.ts` asks it when it says whether a card needs the person, so every list and number agrees.
2. **One clock.** The module that wakes what the bot owes (`owed-wakes.ts`) becomes the one that brings back anything with a time. A time that passed while the server was down is made up at its start, as now.
3. **Later on a step** is moved over: the answers that put a step off become snoozes in a migration, and the card's control opens the same sheet. What the bot is told of a Later stays as it is.
4. **The sheet** has later today, tomorrow, a day from the calendar, the start of next week and the next list. Where the time is after the day a step or a record is due, or after the end of a request, it says the deadline first and offers a time before it.
5. **The shelf** is a fold on the front page under Done today: each item, when it comes back, and Wake now.
6. **The bot is told** of a snooze and of its end as items that need no answer. For a record it moves the record's next date, as the skill says for a Later on a record's face.
7. **The next list** as a time needs the release of `day-order`: the item comes back when the next day's list is released, or at the release time when there is none.

## Validation

- [ ] Each kind of card that needs the person, and a task, can be snoozed from the current item, from Then and from the view.
- [ ] A snoozed item is in no path, no view and no number, and is on the shelf with its time.
- [ ] At its time it is back by itself, also on an open page, with no message, no push and nothing unread.
- [ ] A time that passed while the server was down brings the item back at the next start.
- [ ] Wake now brings it back at once.
- [ ] Snoozing a request past its end, and a step or a task past the day it is due, warns with the deadline and offers an earlier time.
- [ ] A step that was put off with Later before this is on the shelf after the migration, and comes back on its day.
- [ ] Later on a step card and Snooze on the front page are the same control, and either shows on the other.
- [ ] A promise of the bot's that wakes at a time still wakes once, by the same clock, and is not on the shelf.
- [ ] The bot moves the next date of a snoozed task, and the task is not in the next telling until then.
- [ ] Until the next list brings the item back at the next release.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A record the bot still names.** The bot may tell of a snoozed task before it has moved its date. The Desk's own snooze keeps it out of sight until its time, whatever the telling says.
- **The migration** of Later answers changes rows of a card that can be answered more than once. It keeps every answer, and only moves the time.

## Notes

## Follow-ups
