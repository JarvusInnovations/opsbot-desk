---
status: done
depends: [stage-drawings]
specs:
  - specs/model.md
pr: 12
---

# Plan: Stages in the chat list

## Scope

Show on each row of the chat list how far the person's messages in that chat have come, so several chats with messages in progress can be read at a glance.

Out: any new stage or drawing, and a visible count of the messages in progress.

## Implements

- `specs/model.md`: The stages of a message.
- `design/README.md`: the rule for a chat's row.

## Approach

1. Server: each thread in the list carries `pending`: the stage furthest behind among the person's messages after the last answered one, and how many there are. It is computed when the list is read. Nothing new is stored.
2. Client: the module that words the line under a message also words the row, so both pick the same drawing from the same facts. The row uses the same drawing component.
3. Client: the list is already asked for again on each change of a message. An answer that arrives after a newer one is now dropped, so a row does not go back a stage.

## Validation

- [x] A row moves through the stages, live, and gives way to Working when the steps begin.
- [x] A change of only the bot's state changes the drawing on the row.
- [x] Of several messages the row shows the one furthest behind, and its label says how many.
- [x] A late answer about the list does not take a row back. The test fails without the guard.
- [x] The row's height and the title's width are the same with and without the drawing, at 390 and 1280 wide, and nothing touches the highlight.
- [x] Nothing moves with reduced motion.
- [x] The repository's checks pass in CI.

## Notes

- A message that was passed over, because the bot answered only a newer one, no longer counts as in progress in the list. Its own line in the chat stays.
