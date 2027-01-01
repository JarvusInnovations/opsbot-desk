---
status: in-progress
depends: [your-step-card, work-cards, open-items-drawer, needs-you-home]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: What the bot owes

## Scope

The bot says "Next: I will do this" at the end of a message, is pulled to other threads, and the promise sits with nothing that shows it. Give the promise a card that is open until it is kept, and have the loop reminded of it.

In: the card, its nudge, its place in the drawer, on the thread's row and on the home screen, when it goes stale, the commands, the two items of the loop, and the habit in the skill.

Out: what the bot owes as a part of the daily list, and a due time on a promise.

## Implements

- `specs/model.md`: Owed; What is open in a thread, with the drawer, the chat list and the view of all threads.
- `specs/architecture.md`: What the bot owes, under *Joining the bot's loop*.

## Approach

1. The card follows the step for the person: a row that the card names, and nudges as rows of their own that go through the stages of an answer.
2. `cards.ts` says that it is open and does not need the person. What needs them asks by kind, so nothing there changes.
3. Put on a thread without words it is attached as work is. On a post it is a card like the others. Settling with a post is a field of the post, in one transaction with it.
4. `GET /api/open?needs=bot` is the other half of `needs=you`. The page has one component for the section and one for the view, and both lists use them.
5. The drawer puts a worker under the promise that names it, by the id the server found for the key.
6. The heartbeat script asks for what is stale at every check, and the count of periods in the key makes each item come once.

## Validation

- [ ] The bot posts with `--owes`; the thread's row, the drawer and the home screen show it, and the number of what needs the person stays.
- [ ] A nudge arrives as an item, has stages, and cannot be repeated for 10 minutes.
- [ ] `--settles`, `owed done` and `owed drop` close it, and every place clears without a reload.
- [ ] A stale one is styled by the page's own clock, and gives the loop one item each period and no push.
- [ ] A promise and its running worker are one row, with the worker's step as it happens.
- [ ] Making, settling and dropping one never makes a thread unread, moves it or is pushed.
- [ ] Only the bot changes it, and nothing hidden gets on it.
- [ ] A backup holds all of it, and a store from the version before opens in place.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A bot can still promise in prose alone.** Nothing reads its words. The skill makes the card the standard, and nothing enforces it.

## Notes

- A nudge is an answer on a card as far as its stages go. That gave it the line that says how far it has come, and its place among what the person sent, for nothing more.
- The message with such a card can be named by `--to`, also when the person answered nothing on it. Without that the address in an item about it would be refused.
- A settled card keeps the first words. A repeated `--settles` is refused and posts nothing, so a post that is tried again after a lost answer is not said twice.

## Follow-ups

- None.
