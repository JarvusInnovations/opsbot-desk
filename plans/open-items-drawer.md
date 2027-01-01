---
status: planned
depends: [references-and-asks]
specs:
  - specs/model.md
---

# Plan: The drawer of open items

## Scope

Each chat has a drawer of what is open in it, and the chat list says how many things in a chat need the person.

In: a control in the chat's header with the count, a panel beside the conversation on a wide screen and a sheet on a phone, rows that lead to their cards, and the count in the list.

Out: answering from the drawer, and a drawer across all chats.

## Implements

- `specs/model.md`: What is open in a thread. The drawer's own part of the spec is written with it.

## Approach

1. The drawer reads `GET /api/threads/<thread>/open` and nothing else. First what needs the person: asks and approvals. Then what is under way: work, pull requests, issues.
2. A row scrolls to its card and marks it, and loads earlier messages when the card is among them.
3. It is in the address, under `/chat`, so Back closes it as it closes the viewer.
4. The list carries the number of open asks and approvals of each chat.

## Validation

- [ ] The drawer holds each open item once, in that order, and follows the feed.
- [ ] A row leads to its card, also to one that is not loaded yet.
- [ ] Back, Escape and its own control close it. On a wide screen it can stay open.
- [ ] The count in the list falls when an ask or an approval is answered, and the row keeps its height.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.

## Risks / unknowns

- **An approval request can end by time alone**, which no notice tells.
