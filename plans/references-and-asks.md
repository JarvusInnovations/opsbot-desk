---
status: done
depends: [work-cards, markdown-rendering, approvals]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 17
---

# Plan: References and asks

## Scope

A pull request or an issue that is named in a chat is a long address, and nobody sees there whether it was merged. A question of the bot's is a card that only fills the box, so several of them cannot be answered one by one.

In: short links with a state for pull requests and issues at GitHub, a thin card for each that follows it until it ends, asks that are answered on their cards, and both in what a thread has open.

Out: the drawer that shows what is open and the count of it in the chat list (plan `open-items-drawer`, next), GitHub Enterprise and other hosts, and an open ask making an effort your move (plan `structure`).

## Implements

- `specs/model.md`: References; Ask; What is open in a thread.
- `specs/architecture.md`: Reading GitHub; Asks, under *Joining the bot's loop*.

## Approach

1. **One kind of card, `reference`, for both.** At GitHub the two share their numbers, and an address that says issue can lead to a pull request. So there is one row for an item, which knows its type, and one kind of card. The pull request card the bot could post becomes this card, and one elsewhere than at GitHub becomes a link card.
2. Store: a row for each item, a row for each mention, and a card where a thread names an item first. A question is a row that its card names, and the answer a row of its own. Both are apart from the big store module and use its transaction and its log.
3. Which address names an item is one small file that the page uses as well. The server finds them with the same Markdown parser and settings as the page, so code is code on both sides.
4. Reading GitHub: one module reads one item with conditional requests. Another decides what is due, how fast, and when to stop. Tests run both against a stand-in on the same machine.
5. Feed: one notice for each thread that names a changed item, and the page asks once for how all items of that thread stand. A message carries the ones it names, so a new link is short at once.
6. Asks take the way of an answered approval request: wake line, notice, item. An answer is held on the page the same way.
7. A store from before moves up once: its questions and pull request cards are converted, and its latest 2,000 messages with such an address are looked through.

## Validation

- [x] Every form of an address is short and leads where it was written to, and one in code, or in a file, is left alone.
- [x] Each state GitHub has is one of the Desk's, with a shape and words of its own.
- [x] An item has one card in a thread, under the first message that names it, and its state changes everywhere on the open page without a reload.
- [x] A change makes nothing unread, moves no chat, and is neither pushed nor given to the loop.
- [x] Without a token nothing is asked of GitHub, and a later start with one reads what was named.
- [x] What did not change costs nothing of the limit, the pace slows down, and never more than 60 requests go out in a minute.
- [x] GitHub's limits and refusals are waited out, and its redirects are followed only to itself.
- [x] The token is in no answer, no log line, no error and not in the store.
- [x] An ask is answered once, with options, words or both, can be undone, and arrives as an item with its id, the numbers and the words.
- [x] Six asks on one message are answered each by itself. Writing in the thread answers none.
- [x] The bot can withdraw an ask, and an answer to it is then refused.
- [x] A backup holds all of it, and a store from the version before opens in place.
- [x] Long names, titles and options fit at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.
- **A token may not be able to read check runs.** Its checks are then not shown, unless a commit status failed or is pending.

## Notes

- Opening a chat asks GitHub again for what ended there or was not found, at most every 10 minutes. What was merged is left out, since that cannot change.
- The link of a worker's card still shows as an address. It is not a message, so nothing follows it.

## Follow-ups

- The drawer and the count in the chat list: plan `open-items-drawer`.
