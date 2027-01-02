---
status: cancelled
depends: [chat, references-and-asks, records-in-the-list]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Structure

## Scope

A thread can gain structure, and structured work has a home.

In: record cards in threads, made when a record is created or changed and wherever one is referenced; the structure store (streams, efforts) as gitsheets records in the bot's repository; "Give it structure" with its five steps and their undo; Channels on the chat screen; the Everything screen (streams down, whose move across) with summary lines; the projects bar with pins, frecency and the searchable "more" list; Not now and Snooze with the Snoozed shelf and the deadline warning; an open ask, or a step that needs the person, making its effort your move (the cards themselves are done, in `references-and-asks` and `your-step-card`); computed whose-move; light plans on an effort; an importer for a deployment's existing work records.

Out: the daily list, the week frame and the buffer (plan `today`); artifacts and agent runs (plan `work-pages`); the projects and asks extensions beyond their declared shape.

## Implements

- `specs/model.md`: Structure on a thread; Effort; Stream; Project; Ask; Snooze.
- `specs/architecture.md`: the structure store; the due script and cycle-end rows; the shape of an extension.
- `specs/principles.md`: 2, 5, 6, 7.

## Approach

1. Sheet definitions for streams and efforts, with a recall the kit can run. The server writes through gitsheets, one commit per change.
2. Each structure step is one small write to the record and one line in the conversation. Undo is the reverse write.
3. Whose-move is a pure function of the record and the thread's open ask. It is computed on read and never stored.
4. Snooze: time-based returns come through the due script; event-based returns are checked by the bot each cycle.
5. Frecency is one visible function: the person's touches weigh more than the bot's, and a touch decays with age.
6. A card can be the face of a task of the bot's already (`records-in-the-list`). An effort uses the same link.
7. The importer maps an existing work record to an effort and a thread, and is run once per deployment by hand.

## Validation

- [ ] A loose thread given only a done-when becomes an effort, appears on Everything under no stream, and keeps every message.
- [ ] Filing it under a stream shows it in that stream's channel and row; unfiling returns it to Chats with nothing lost.
- [ ] Each step writes one commit to the bot's repository, attributed to the person, and the kit's recall lists the effort at the next cold start.
- [ ] An effort whose plan step depends on an unfinished step reads blocked; finishing that step makes it ready, with no state written.
- [ ] Marking an effort done without evidence is refused.
- [ ] A snooze until a time returns the item at that time with no message in any thread. A snooze past a recorded deadline warns first.
- [ ] With forty projects, the bar shows pinned ones first, then by frecency, and the "more" list finds one by typing three letters. A hidden project with an open ask shows in the count.
- [ ] Giving a thread a done-when leaves an effort card in the thread. Naming that effort in another thread renders its card there, and both show the current state after it changes.
- [ ] Creating a stream asks the test question, and "it ends" leads to a done-when instead.

## Risks / unknowns

- **Two writers.** The server and the bot both write the structure store. Writes carry the base version and a conflict is shown, not overwritten.
- **Event snoozes** depend on what the bot can observe. An event it cannot observe is refused at snooze time.

## Notes

- Cancelled on 2027-01-01, before any of it was started. It was one plan for most of the mock, and the order of work was reversed: the front page first, then small slices that each stand alone.
- Its way of keeping structure stays: the server writes records into the bot's repository through gitsheets, as decision [0001](../specs/decisions/0001-two-stores.md) chose. Plan [`contracts`](contracts.md) builds that, with what decision [0002](../specs/decisions/0002-the-bot-keeps-structure.md) adds.
- Its parts went to [`contracts`](contracts.md), [`snooze`](snooze.md), [`everything`](everything.md), [`streams`](streams.md) and [`projects`](projects.md), in that order.
- Not planned any more: the projects bar, light plans on an effort, record cards of every kind, snooze until an event, and the importer (`specs/model.md`, *Not planned*). An adopting bot maps or converts its own records.
