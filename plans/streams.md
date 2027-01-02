---
status: planned
depends: [everything, contracts]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Streams

## Scope

A thread can be filed straight under a stream, as upkeep. A stream never ends, and gives Everything its rows and the thread list its channels. Projects, which can live in a stream, come with the next plan.

In: the stream as a record in the bot's repository, by its contract; the stream as one field in a thread's header, written at once when the person sets it; the line in the conversation; the rows of Everything; the thread list grouped by stream; the summary line; the test question for a new stream.

Out: projects in a stream, and the stream's page that lists them (plan [`projects`](projects.md)); states of a stream, a cap on one and an activity bar, which are not planned; a drop box that sorts.

## Implements

- `specs/contracts.md`: Stream.
- `specs/model.md`: Stream; Structure on a thread, filing; Everything, with streams.
- `specs/architecture.md`: the cycle end row.
- `specs/principles.md`: 2, 6 and 15.

## Approach

Decisions: [0002 records through contracts](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record** is the one of the stream contract, with the sheet definition that `contracts` ships. A thread is in one stream at most, which the writer checks.
2. **Reading.** The server reads the streams through the reader of [`contracts`](contracts.md).
3. **Filing.** The header of a thread has the field. The person picks a stream or none. After the hold the server writes it through the writer: the thread out of the stream it was in and into the other, as one commit by the person. Then the line "Filed under Trail map" is put in the conversation.
4. **A new stream** is asked for in the same place. The Desk asks the test question first. A yes writes the record. A no says that this is a project and offers nothing more until `projects` is built.
5. **Everything** gets a row for each stream and a last row, Threads. **The thread list** groups its threads under each stream's name, with the summary line, and Threads last.
6. **The skill** says when the bot files a thread by itself, and that it refreshes the summary line of a stream it touched, at the end of a cycle.

## Validation

- [ ] With streams mapped, `status` says that the contract fits, and the kit recalls the streams at a cold start.
- [ ] Filing a thread is one commit by the person in the bot's repository, with one line in the conversation, and shows at once in the stream. It works while the bot is asleep.
- [ ] The bot gets one item for the filing at its next check, and is not woken for it.
- [ ] Unfiling returns the thread to Threads, with nothing lost.
- [ ] A thread that the bot files with its own tools shows in its stream once the bot has pushed, with no step by the person.
- [ ] A thread is in one stream at most: filing it under another takes it out of the first in the same commit.
- [ ] Everything has a row for each stream, and a thread stands in the row of its stream and the column of its state.
- [ ] The thread list shows each stream's threads under its name and summary line.
- [ ] Asking for a new stream asks the test question. "It ends" makes no stream.
- [ ] When the bot changes a stream's summary in the cycle in which the person files a thread there, both stand.
- [ ] With streams not mapped, the field in the header says that streams are not set up, and the rest works.
- [ ] Filing pushes nothing and makes nothing unread.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A thread list in groups** changes the screen people use most. The order in a group stays by what happened last.
- **Whether streams are wanted** is not known from use: nothing built so far needed one. This plan is small on purpose, so that it can be judged before `projects`.

## Notes

## Follow-ups
