---
status: done
depends: [your-step-card, needs-you-home]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 31
---

# Plan: Records in the list

## Scope

A task that the bot keeps in its own repository and a card about it are one thing to the person. What needs them is one list of both.

In: the link from a step for the person to a record; what an answer on such a card tells the bot; closing and renaming a record from the bot's side; the bot telling the Desk which records of a sheet need the person; those without a card in the home section and the full view, with Done; how old the telling is.

Out: the link on asks, approvals and other kinds of card, though nothing in it is about steps; the Desk's own structure records (plan `structure`); the bot's order over cards and records together (plan `today`).

## Implements

- `specs/model.md`: One list, composed, with both of its parts; what it changes in What needs the person, in all threads.
- `specs/architecture.md`: Records of the bot's own.

## Approach

1. The link is a table of its own by the id of what a card names. A card's kind says when it is over, and the link asks.
2. The mirror is two tables: the sheets with when each was told, and their records. A telling replaces a sheet in one transaction.
3. The server composes: a record is left out while the latest card of it is not over, and until the bot has told of the sheet again after an answer ended it. `GET /api/open?needs=you` carries the sheets beside the cards.
4. A Done on a row is a row of its own with a number, as the answers to a step are, so its key is never one that the loop has seen.
5. The page holds a Done as it holds an answer. It asks for the list again at each notice about records, and for nothing else.

## Validation

- [x] A step is posted with `--record` and through `--card`, and a second card of the same record is refused with the id of the first.
- [x] Each answer on it reaches the bot with the record.
- [x] `record closed` closes the card as done outside the Desk, live, with no push and nothing unread.
- [x] `records sync` replaces a sheet, and a list that is not whole changes nothing.
- [x] A record is in the list once: as its card, or as a row in the order of the rule.
- [x] Done on a row can be undone, reaches the bot once, and the row says that it was sent until the next telling.
- [x] The number on top is the cards and the records without one, and the cards alone are what the chat list counts.
- [x] What was told more than an hour ago says so, and so does a sheet that was never told.
- [x] A backup holds the link and the mirror, and a store from the version before opens in place.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The mirror is as good as the bot's habit.** A bot that forgets to tell leaves an old list. The heading says how old it is.

## Notes

- `specs/architecture.md` has the server keep the Desk's own structure in the bot's repository. That is about efforts, streams and daily lists. The bot's own sheets are another thing: the server does not open them, and the spec now says so.
- A Done on a row is held for the time to undo, as every other answer on the page is.
- A row that was sent stays in sight and is not in the number, because it is the bot's turn.
- A telling that comes before the bot has read a Done, or a Can't, is no word on it. So the Desk keeps whether each was read.
- Where the person said Done and the record then closes, the card says done and checked, because "outside the Desk" would not be true.
- A record that is renamed does not change the words of the step. They are what the person was asked.

## Follow-ups

- Tracked as plan `structure`: the same link for efforts. Tracked as plan `today`: the bot's order over cards and records.
- The link on asks, decisions and owed cards: none planned yet. It takes the field on the card, and the kind's own word for when it is over.
