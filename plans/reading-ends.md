---
status: done
depends: [answer-stages]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 40
---

# Plan: Reading comes to an end

## Scope

A card the bot had read and posted nothing about said "is reading this" each time the bot was at work on anything, for hours. The page took any work for the reading, and only a post ended it.

In: the stage `read`, for a message, an answer on any card, a nudge, and a Done on a record.

Out: what the bot does with an answer. The skill asks for a reply to each.

## Implements

- `specs/model.md`: The stages of a message; Records without a card.
- `specs/architecture.md`: Stages and presence.

## Approach

1. The server ends the reading where it ends live steps: when the bot leaves `working`, or starts anew after a silence.
2. When it ended is a column beside the stage, because the check on `stage` cannot be changed in place. The stage that is shown comes from both.
3. What was `reading` in a store from before counts as read.

## Validation

- [x] For a message and for each kind of card: it is read once the work ends, stays so when the bot works on something else, and a later reply takes its place.
- [x] A Done on a record says that it was read.
- [x] The drawing on the card and on the chat's row comes to rest, without a reload.
- [x] A store from before moves up in place.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- A Done on a record had no stages, only "Sent". It says that the bot has read it now.
- No script of the loop changed. The cycle end script and the waker tell of `idle` as before.

## Follow-ups

- None.
