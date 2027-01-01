---
status: done
depends: [references-and-asks]
specs:
  - specs/model.md
pr: 20
---

# Plan: The drawer of open items

## Scope

Each chat has a drawer of what is open in it, and the chat list says how many things in a chat need the person.

In: a control in the chat's header with the count, a panel beside the conversation on a wide screen and a sheet on a phone, rows that lead to their cards, and the count in the list.

Out: answering from the drawer, and a drawer across all chats.

## Implements

- `specs/model.md`: What is open in a thread. The drawer; What needs the person, in the chat list.

## Approach

1. The drawer reads `GET /api/threads/<thread>/open` and nothing else. First what needs the person: asks and approvals. Then what is under way: work, pull requests, issues.
2. A row scrolls to its card and marks it, and loads earlier messages when the card is among them.
3. As a sheet it is in the address, under `/chat`, so Back closes it as it closes the viewer. Beside the conversation it is a setting of the device and not in the history: one that stays open from thread to thread would otherwise take Back away from them.
4. The list carries the number of open asks of each chat, and when each open request ends. So the page knows by itself when a request no longer counts, as its card does.
5. The page and the server share one file that says when a card is open and whether it needs the person. What the page learns of a card from its message is used in the drawer too, so the two never differ.

## Validation

- [x] The drawer holds each open item once, in that order, and follows the feed.
- [x] A row leads to its card, also to one that is not loaded yet.
- [x] Back closes the sheet. Escape and its own control close it in both forms. On a wide screen it can stay open.
- [x] The count in the list falls when an ask or an approval is answered, and the row keeps its height.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **An approval request can end by time alone**, which no notice tells. The page has the time and looks at its clock.

## Notes

- An ask could have been answered from its row. It is not, because a row is one line and a tap meant for the card could answer.
- The panel needs 1280px: the list, the drawer and a conversation that can still be read. Narrower desktops get the sheet.
- While an answer can still be undone, its item stays in the drawer, because nothing has been answered yet.

## Follow-ups

- None. A view of what needs the person across all chats is named in `specs/model.md` as later, and has no plan yet.
