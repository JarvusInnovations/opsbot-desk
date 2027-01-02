---
status: planned
depends: [streams, contracts]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Efforts

## Scope

A chat can say when it is done. It is then an effort, and it is closed by the card that says all is done, with its evidence.

In: the effort as a record in the bot's repository, by its contract; the done-when in the chat's header, written at once when the person sets it; the line in the conversation; evidence on the card that says all is done, required on an effort's chat; the effort written as done when the person archives from that card; dropping one; whose move an effort is, from how its chat stands; the done-when on a chat's card in Everything.

Out: a plan with steps on an effort, which is not planned; pinned work (plan [`pinned-work`](pinned-work.md)); a page of its own for an effort; an importer for a deployment's older work records: the adopting bot maps or converts its own, as `specs/contracts.md` says.

## Implements

- `specs/contracts.md`: Effort.
- `specs/model.md`: Effort; Structure on a thread, the done-when; what changes in All done and in Archived threads.
- `specs/architecture.md`: what changes in All done.
- `specs/principles.md`: 2, 7, 9 and 15.

## Approach

Decisions: [0002 records through contracts](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record** is the one of the effort contract, with the sheet definition that `contracts` ships. One open effort for a chat, which the writer checks.
2. **Reading.** The server reads the efforts through the reader of [`contracts`](contracts.md).
3. **Setting it.** The header of a chat has "Done when" under the title. The person writes one sentence. After the hold the server writes a new record through the writer, as one commit by the person, and puts one line in the conversation.
4. **The card.** `done` takes `--evidence`: what settled it and where to see it. On a chat with an open effort the server refuses the card without it. The card shows the done-when above what was done, and the evidence under it.
5. **Closing.** Archive on that card archives the chat and writes the effort as `done` with the card's evidence, in one act. Where the write fails, the chat is not archived, and the page says so. A Not yet leaves it open.
6. **Another way to archive.** The question before archiving names the open effort. Archived anyway, the record stays open, and the skill says to ask or to drop it, never to close it without evidence.
7. **Whose move** is the function of `everything`. The header says it in a word beside the done-when.

## Validation

- [ ] With efforts mapped, `status` says that the contract fits, and the kit recalls the open efforts at a cold start.
- [ ] A done-when set by the person is one commit by the person in the bot's repository, with one line in the conversation, and shows at once. It works while the bot is asleep. The chat keeps every message.
- [ ] The bot gets one item for it at its next check, and is not woken for it.
- [ ] An effort the bot writes with its own tools shows in the chat's header once the bot has pushed.
- [ ] Taking the done-when away writes the effort as dropped, and the chat is as before.
- [ ] On a chat with an open effort, a card that says all is done is refused without evidence, and shows the done-when and the evidence with it.
- [ ] Archive on that card archives the chat and writes the record as done with that evidence, in one act. There is no other control that closes an effort.
- [ ] Not yet leaves the effort open.
- [ ] Archiving from the menu asks first and names the effort. Archived anyway, the effort is still open in its record.
- [ ] An effort whose chat has an open ask reads your move. When the ask is answered and the bot owes something, it reads the bot's move, with nothing stored.
- [ ] The card of the chat in Everything shows the done-when.
- [ ] With efforts not mapped, the header has no "Done when", and the rest works.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Two stores in one act.** The answer on the card is in the Desk's store and the effort in the bot's repository. The record is written first, so a failure leaves an effort that is done in a chat that is not archived yet, and never the other way round.
- **Evidence is words.** The Desk checks that it is there and not that it is true.

## Notes

## Follow-ups
