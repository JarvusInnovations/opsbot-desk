---
status: planned
depends: [streams, contracts]
specs:
  - specs/principles.md
  - specs/contracts.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Projects

This plan was `efforts`. It was revised on 2027-01-02, before any of it was started: the word effort went away, and a project can have many threads. On the same day the owner decided that a stream is optional.

## Scope

A piece of work that ends is a project: it has a done-when and a state, lives in one stream at most, and threads, tasks and notes belong to it. It is finished from the card that says all is done, with its evidence.

In: the project as a record in the bot's repository, by its contract; a thread put into a project or taken out, and a new project made from a thread, each written at once; the project and its done-when in the thread's header; the line in the conversation; the card that says all is done saying that the project is done, with evidence; the project written as finished when the person archives from that card; whose move a project is, from how its threads stand; a stream's page with its projects and its loose upkeep; the project's name on a thread's card in Everything; the link to the same project in another system, shown as a link.

Out: a plan with steps on a project, which is not planned; pinned work (plan [`pinned-work`](pinned-work.md)); a bar of projects with pins, and any view beyond the stream's page; reading any other system that a project links to; how a note belongs to a project, which is not designed.

## Implements

- `specs/contracts.md`: Project; the `project` field of a task.
- `specs/model.md`: Project; Structure on a thread; Stream, its page; what changes in All done.
- `specs/architecture.md`: what changes in All done.
- `specs/principles.md`: 2, 7, 9 and 15.

## Approach

Decisions: [0002 records through contracts](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record** is the one of the project contract, with the sheet definition that `contracts` ships. The writer checks that a project has one stream at most and that a thread is in one project at most.
2. **Reading.** The server reads the projects through the reader of [`contracts`](contracts.md).
3. **The header of a thread** has one field for where it belongs. The person picks a project, or a stream for upkeep, or none. A new project takes a name, a done-when and, if the person picks one, a stream. After the hold the server writes through the writer, as one commit by the person, and puts one line in the conversation. Putting a thread into a project takes it out of the stream's own list in the same commit.
4. **The card.** `done` takes `--project` with `--evidence`: what settled it and where to see it. The server refuses the one without the other, and refuses it in a thread that belongs to no project. The card then shows the done-when above what was done, and the evidence under it.
5. **Finishing.** Archive on such a card archives the thread and writes the project as `finished` with the card's evidence, in one act. Where the write fails, the thread is not archived, and the page says so. A Not yet changes nothing.
6. **State.** `moving` and `waiting` are the bot's to keep, and the skill says when. The Desk writes only `finished`.
7. **Whose move** is the function of `everything` over the project's threads. The header says it in a word beside the done-when, and the current item of the front page names its project with the same word.
8. **A stream's page** lists its projects, each with its state, its done-when and its threads, and then the stream's loose upkeep. Projects without a stream have a group of their own, No stream, wherever projects are grouped by stream.
9. **`external`** is shown as a link in the header when it is an `https` address, and as plain words otherwise. No code reads what it leads to.

## Validation

- [ ] With projects mapped, `status` says that the contract fits, and the kit recalls the open projects at a cold start.
- [ ] A new project made from a thread is one commit by the person in the bot's repository, with a name, a done-when and the stream that was picked, and one line in the conversation. It works while the bot is asleep.
- [ ] The bot gets one item for it at its next check, and is not woken for it.
- [ ] A project made without a stream is whole, and is in the group No stream in Everything and in the thread list. Nothing files it by itself.
- [ ] A second thread put into the same project shows the same done-when in its header. A thread cannot be in two projects, or in a project and straight in a stream.
- [ ] A project the bot writes with its own tools shows in its threads' headers once the bot has pushed.
- [ ] Taking a thread out of its project leaves the project as it was, and the thread is unfiled.
- [ ] `done --project` without evidence is refused. With it, the card shows the done-when and the evidence.
- [ ] Archive on that card archives the thread and writes the project as finished with that evidence, in one act. A card without `--project` archives the thread and leaves the project.
- [ ] Not yet leaves the project as it was.
- [ ] A project with a thread that has an open ask reads your move. When the ask is answered and the bot owes something there, it reads the bot's move, with nothing stored.
- [ ] A stream's page lists its projects with their states, and its loose upkeep under them.
- [ ] The card of a thread in Everything names its project, and the thread stands in the row of the project's stream.
- [ ] A project with `external` set shows it as a link, and the server has made no request to where it leads.
- [ ] With projects not mapped, the header offers only streams, and the rest works.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Two stores in one act.** The answer on the card is in the Desk's store and the project in the bot's repository. The record is written first, so a failure leaves a project that is finished in a thread that is not archived yet, and never the other way round.
- **Evidence is words.** The Desk checks that it is there and not that it is true.
- **A stored state beside a computed move.** `moving` and `waiting` are kept by the bot, and whose move it is, is worked out from the threads. The two can disagree. The page shows both and changes neither.
- **Notes.** A day note is of a day, and how a part of it belongs to a project is not designed. This plan does nothing for it.

## Notes

## Follow-ups
