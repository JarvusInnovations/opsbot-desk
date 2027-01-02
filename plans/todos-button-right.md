---
status: done
depends: [pad-header-and-new-lines]
specs:
  - specs/pads.md
  - specs/model.md
pr: 59
---

# Plan: The open todos at the right of the day's header

## Scope

The owner asked for the way to the open todos to be at the right, apart from the ways to other days. Nothing else of the header changes.

## Implements

- `specs/pads.md`: The day screen, *The header holds still*.
- `specs/model.md`: The pad, its header.

## Approach

1. In `DayHeader.tsx` the last control goes to the end of the row.
2. On a phone narrower than 22.4rem that control has its word and no drawing, so the row fits and the two groups are apart. Every control keeps its height and at least 44 px of width.
3. The room of a scroll bar is kept at every width, because a control at the right edge would move with it.

## Validation

- [x] At 320, 390, 762 and 1440 wide the open todos end where the header ends, at least 12 px from the calendar, and the other controls are together. No box changes between dates and states.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- The room of the scroll bar is nothing where it lies over the page, as on phones.

## Follow-ups

- None.
