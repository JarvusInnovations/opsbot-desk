---
status: done
depends: [composer-lists]
specs:
  - specs/model.md
pr: 72
---

# Plan: Tab in the box to write in

## Scope

In the box where a message is written, Tab and Shift+Tab move the lines of a list and of code, and the focus stays. Escape takes the focus out.

Out: numbering items again, and the outline of pads, which has keys of its own.

## Implements

- `specs/model.md`: Thread, *Tab indents in the box, and never leaves it* and *Escape leaves the box*.

## Approach

1. `tabInList` in `client/src/lib/list-lines.ts` is a pure function from a text and its selection to one change and the selection after it, or to nothing.
2. The box makes that change the way it makes the one of a new line, through the browser's own editing command, so its undo takes it back.
3. Escape is heard on the window, after the screen. The screen marks the key as used when it closes something, and then the box leaves it alone.

## Validation

- [x] Every marker, one line and several, with spaces and with a tab character, has a unit test for both keys.
- [x] Lines that are no list stay as they are, and the focus stays in the box.
- [x] In code, Tab is two spaces at the cursor.
- [x] In a browser: one undo takes back a change of one line and of several, and the selection stays on its text.
- [x] In a browser: Escape leads to Send. With a thread open beside the list, the first press closes the thread and the next leads to Send.
- [x] While an input method is composing, Tab is left to it.

## Risks / unknowns

- **Not tried in Safari or Firefox.** The tests run in Chromium.

## Notes

- In the box of an open thread, Escape closes the thread, as before, and so never leads to Send there. Ctrl+Enter and Cmd+Enter send.
- A line of which only the break before it is selected does not move.
- An empty line in selected code gets no spaces.
- Tab with Ctrl, Alt or Cmd is left to the browser.
- A change that would make the text longer than the box allows is not made.

## Follow-ups

- None.
