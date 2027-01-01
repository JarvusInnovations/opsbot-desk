---
status: done
depends: [owed-card]
specs:
  - specs/model.md
pr: 37
---

# Plan: What the bot owes, as a chip in the header

## Scope

The section "Robin owes" on the home screen pushed the threads down, and is not needed at a glance. Its place is taken by a chip in the header with the number, which leads to the view of all of it.

In: the chip, its stale and its selected state, and the section gone from the home screen.

Out: the view at `/chat/owed`, the marker on a thread's row, the drawer, the card and the section "Needs you", which all stay as they are.

## Implements

- `specs/model.md`: What the bot owes, in all threads.

## Approach

1. The chip is a link after search in the header. It counts the same items as the view, by the page's own clock.
2. The words of its name are made in `client/src/lib/owed.ts`, beside those of the thread's row.
3. The section of the home screen is only for what needs the person again, and takes no view.
4. Back on the list, the focus returns to the chip, as it did to "Show all".

## Validation

- [x] The home screen has no section of what the bot owes, and "Needs you" is as it was.
- [x] The chip has the number, follows the feed without a reload, and is not there when nothing is owed.
- [x] When something is stale it is stronger, and its name says how many.
- [x] It leads to the view, and Back returns to the list with the focus on it. Beside the list it shows that the view is open.
- [x] At 390 wide the header stays one line, and the chip is at least 44px both ways.
- [x] It works by keyboard, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- The name says a whole number of hours in words, "2 past two hours", because "2 past 2 h" is hard to follow when it is read out. Any other length is said as elsewhere.
- Pressed while the view is open, the chip keeps what the history says of the way back, so Back leads where it did.

## Follow-ups

- None.
