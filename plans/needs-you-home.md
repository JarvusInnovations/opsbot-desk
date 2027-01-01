---
status: done
depends: [open-items-drawer]
specs:
  - specs/model.md
pr: 24
---

# Plan: What needs the person, on the home screen

## Scope

The chat list starts with what needs the person in all chats, and a view of its own has all of it.

In: the decision that the person's list is composed and not stored, in the spec; one read route over all threads; the section on top of the chat list; the full view under `/chat/needs-you`; the way from an item to its card and back.

Out: records in the list, the bot's order and the release (plan `today`); the link from a card to a task record (plan `structure`); answering from the list; a number on the app's icon.

## Implements

- `specs/model.md`: What needs the person, in all threads; the first half of One list, composed.

## Approach

1. `GET /api/open?needs=you` reads the cards of the threads that count something, in one query, and asks `cards.ts` of each whether it is open. There is no new table.
2. The order is one function in `cards.ts`. The server sorts by it, and the page again by its own clock, because a request moves up as its end comes near and nothing tells.
3. A kind of card joins by what it says in `cards.ts`: that it is open and that it needs the person. It comes last in the order, under "Also for you", until the order names it. Steps for the person are named, and say there which of them came back.
4. An item leads to `/chat/<thread>?m=<message>&c=<card>`. The chat goes to the card as from a row of the drawer, and then takes both out of its address.
5. Out of the full view, each link says in the history that Back is to return there. The view keeps how far down it was and which row was taken.

## Validation

- [x] The section is there only while something needs the person, shows five at most, and leads to the rest.
- [x] The full view has the groups of the rule in order, follows the feed, and says when it is empty.
- [x] An item leads to its card, also to one that is not loaded yet and past the line above what is new. Back returns to the view as it was left.
- [x] The number equals the sum of the chat list, through answers, a withdrawal, an end and a return by the clock, and more than one page of threads.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Cards of a busy thread.** Each open card is read by itself. Asks and requests that were answered are left out by the query, so what is read is about as much as is shown.

## Notes

- The number on the app's icon stays what it was: unread messages.

## Follow-ups

- Tracked as plans `structure` and `today`: records in the same list.
