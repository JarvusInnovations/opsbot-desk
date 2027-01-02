---
status: planned
depends: [streams, records-contract, day-order]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Efforts

## Scope

A chat can say when it is done. It is then an effort, and it is closed by the card that says all is done, with its evidence.

In: the effort as a record of the bot's, with a sheet definition in the skill; the telling and the mirror; the done-when in the chat's header, set by the person as a pending change or by the bot; the line in the conversation; evidence on the card that says all is done, required on an effort's chat; closing the effort when the person archives from that card; dropping one; whose move an effort is, from how its chat stands; the done-when on a chat's card in Everything.

Out: a plan with steps on an effort, which is not planned; pinned work (plan [`pinned-work`](pinned-work.md)); a page of its own for an effort; an importer for a deployment's older work records, which has nothing to do now that the records are the bot's.

## Implements

- `specs/model.md`: Effort; Structure on a thread, the done-when; What the bot keeps, for efforts; what changes in All done and in Archived threads.
- `specs/architecture.md`: Efforts, streams and the daily list; what changes in All done.
- `specs/principles.md`: 2, 7 and 9.

## Approach

Decisions: [0002 the bot keeps structure](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record**: the chat, the done-when, the state (`open`, `done`, `dropped`), and the evidence once it is done. One open effort for a chat.
2. **The telling.** Efforts are a kind in the mapping of [`records-contract`](records-contract.md), and its script tells the Desk at the end of each cycle of those that are open and those closed since. The pending module is that of `day-order`.
3. **Setting it.** The header of a chat has "Done when" under the title. The person writes one sentence. It shows at once as pending, and after the hold it is an item for the bot, which writes its record. The telling at the end of that cycle confirms it. Then one line is put in the conversation.
4. **The card.** `done` takes `--evidence`: what settled it and where to see it. On a chat with an open effort the server refuses the card without it. The card shows the done-when above what was done, and the evidence under it.
5. **Closing.** The item the bot gets when the person archives from the card says that the chat has an open effort. The bot sets it done with the evidence of that card, and the end of the cycle tells the Desk. A Not yet leaves it open.
6. **Another way to archive.** The question before archiving names the open effort. The item the bot gets says so, and the skill says to ask or to drop it, never to close it without evidence.
7. **Whose move** is the function of `everything`. The header says it in a word beside the done-when.

## Validation

- [ ] The sheet definition is in the skill, and the kit recalls the open efforts at a cold start.
- [ ] A done-when set by the person shows at once as pending, reaches the bot as one item, and is shown as written after the bot's telling, with one line in the conversation. The chat keeps every message.
- [ ] Taking the done-when away drops the effort, and the chat is as before.
- [ ] On a chat with an open effort, a card that says all is done is refused without evidence, and shows the done-when and the evidence with it.
- [ ] Archive on that card archives the chat, and the bot's record is done with that evidence after its next cycle. There is no other control that closes an effort.
- [ ] Not yet leaves the effort open.
- [ ] Archiving from the menu asks first and names the effort. Archived anyway, the effort is still open in the bot's record.
- [ ] An effort whose chat has an open ask reads your move. When the ask is answered and the bot owes something, it reads the bot's move, with nothing stored.
- [ ] The card of the chat in Everything shows the done-when.
- [ ] With the bot not heard from, a pending done-when says so and is never shown as written. The header says when the Desk was last told of efforts once that is too old.
- [ ] On a server that is set apart all of this works.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Two records of one ending.** The card is answered in the Desk's store and the effort is closed in the bot's, a cycle apart. Between the two the chat is archived and the effort reads open. The mirror says how old it is.
- **Evidence is words.** The Desk checks that it is there and not that it is true.

## Notes

## Follow-ups
