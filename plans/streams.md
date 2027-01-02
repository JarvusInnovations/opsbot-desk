---
status: planned
depends: [everything, records-contract, day-order]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Streams

## Scope

A chat can be filed under a stream. Streams are records of the bot's, and give Everything its rows and the chat list its channels.

In: the stream as a record of the bot's, with a sheet definition in the skill; the telling and the mirror; the stream as one field in a chat's header, set by the person as a pending change or by the bot; the line in the conversation; the rows of Everything; the chat list grouped by stream; the summary line; the test question for a new stream.

Out: efforts (plan [`efforts`](efforts.md)); projects, a cap on a stream and an activity bar, which are not planned; a drop box that sorts.

## Implements

- `specs/model.md`: Stream; Structure on a thread, filing; What the bot keeps, for streams; Everything, with streams.
- `specs/architecture.md`: Efforts, streams and the daily list; the cycle end row.
- `specs/principles.md`: 2 and 6.

## Approach

Decisions: [0002 the bot keeps structure](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record**: a name, the chats in it, and an optional summary line with when it was last kept. A chat is in one stream at most, which the telling checks.
2. **The telling.** Streams are a kind in the mapping of [`records-contract`](records-contract.md), and its script tells the Desk at the end of each cycle. The pending module is that of `day-order`.
3. **Filing.** The header of a chat has the field. The person picks a stream or none. It shows at once as pending, and after the hold it is an item for the bot, which writes its record. The telling at the end of that cycle confirms it. Then the line "Filed under Trail map" is put in the conversation.
4. **A new stream** is asked for in the same place. The Desk asks the test question first. A yes sends the item. A no says that this is an effort and offers nothing more until `efforts` is built.
5. **Everything** gets a row for each stream and a last row, Chats. **The chat list** groups its chats under each stream's name, with the summary line, and Chats last.
6. **The skill** says when the bot files a chat by itself, and that it refreshes the summary line of a stream it touched, at the end of a cycle.

## Validation

- [ ] The sheet definition is in the skill, and the kit recalls the streams at a cold start.
- [ ] Filing a chat shows at once as pending. The bot gets one item and writes its record. After that cycle's telling the page shows it as written, with one line in the conversation.
- [ ] Unfiling returns the chat to Chats, with nothing lost.
- [ ] A chat that the bot files shows in its stream after the cycle ends, with no step by the person and no command to tell.
- [ ] A telling that puts one chat in two streams is refused, and the one before stays.
- [ ] Everything has a row for each stream, and a chat stands in the row of its stream and the column of its state.
- [ ] The chat list shows each stream's chats under its name and summary line.
- [ ] Asking for a new stream asks the test question. "It ends" makes no stream.
- [ ] With the bot not heard from, a pending filing says so and is never shown as written. The rows of Everything and the chat list say when the Desk was last told of streams.
- [ ] On a server that is set apart all of this works.
- [ ] Filing pushes nothing and makes nothing unread.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A chat list in groups** changes the screen people use most. The order in a group stays by what happened last.
- **Whether streams are wanted** is not known from use: nothing built so far needed one. This plan is small on purpose, so that it can be judged before `efforts`.

## Notes

## Follow-ups
