---
status: done
depends: [open-at-unread, new-line-on-return, thread-links]
specs:
  - specs/model.md
pr: 52
---

# Plan: Jump to the latest

## Scope

A link to a card far back in a chat leaves the person there, with a long way to scroll to what was said last. Give the conversation a button that goes to its end.

In: the button, when it shows, its count, and where the first tap goes.

Out: a button to the line New when it is further up, and any change to what counts as unread.

## Implements

- `specs/model.md`: Thread, *The latest is one tap away*.
- `design/README.md`: the button to the latest.

## Approach

1. Client only. A thread is loaded from its newest message backward, so the end of what is loaded is always the latest. Nothing has to be loaded for the jump.
2. One function without a page decides, from where the view is and what landed, whether the button shows, its count and whether the line New comes first. A hook measures and scrolls.
3. What was unread at the opening comes from the server's answer, as for the line. What lands later is counted from the newest `landed` that was there when the end was last in view.
4. While a link still leads to its message, the end that is in view for a moment does not count as seen.
5. The button is between the conversation and the box to write in, in a place without height.

## Validation

- [x] It shows when the end is more than a screen away, stays until the end is in view, and is not there at the end.
- [x] A link to a message or a card far back shows it at once, also when that is on an earlier page, and a tap lands on the latest.
- [x] What lands while the person is further up is counted, up to 9+, and moves nothing.
- [x] With the line New further down the first tap goes to it, and the next to the latest.
- [x] A tap focuses nothing, and after a key press Tab goes on from where the jump led.
- [x] The conversation follows its end again after the jump.
- [x] It is right in light and dark, at 390 and 1440 wide, and with reduced motion.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Not tried on a real phone.** The tests use Chrome at a phone's size.

## Notes

- What lands while the page is in sight is marked read at once, wherever the person is in the chat, and gets no line New. So the count of it is the button's own, and the first tap goes to the latest.
- A row, a card or a link to one shows the end of the chat for a moment before it leads away. Without step 4 that would have counted as having seen what is new.
- A browser without the `scrollend` event does not make up for what lands during the glide. The button then stays, and a second tap goes there.

## Follow-ups

- None.
