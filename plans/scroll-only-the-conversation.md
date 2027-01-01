---
status: done
depends: [open-items-drawer, needs-you-home]
specs:
  - specs/model.md
pr: 32
---

# Plan: Only the conversation scrolls

## Scope

A tap on a row of the drawer moved the whole app up in its window, and the drawer out of sight. And steps the bot never followed with an answer stayed live, with a Stop that had nothing to stop.

In: what scrolls when something leads to a message or a card, an app that cannot move in its window, and when live steps end.

Out: how the phone's keyboard is made room for, which stays as it was.

## Implements

- `specs/model.md`: Thread.

## Approach

1. Words for a screen reader only are placed absolutely. Nothing between them and the page was their frame, so those far down in a long conversation made the page as high as the conversation, out of sight. `scrollIntoView` scrolls every box around its target, hidden ones too, and so the page.
2. Each box that scrolls is the frame of what is in it. The app is clipped, which even a script or the browser's own move to the focus cannot scroll.
3. What leads to a message or a card sets the scroll of the conversation by itself.
4. The server ends live steps when the bot stops working or starts something else, and when it posts later in the thread.

## Validation

- [x] Each row of the drawer leads to its card, and the app, the drawer and the window stay where they are, at 1440x900, 1440x600 and 390x844.
- [x] So do a link to a message and one to a card.
- [x] Nothing can scroll the page, also when it is asked to.
- [x] Steps without an answer end when the bot is done working and when it posts later in the thread.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Work that goes on after the bot reported idle** shows no Stop until its next step.

## Notes

- A card higher than the conversation is shown from its beginning. It was centered before, so its beginning was out of sight.

## Follow-ups

- None.
