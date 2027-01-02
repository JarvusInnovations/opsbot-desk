---
status: in-progress
depends: [attachment-viewers]
specs:
  - specs/model.md
---

# Plan: Lists in the box to write in

## Scope

In the box where a message is written, a new line in a Markdown list begins the next item, and on an empty item ends the list.

Out: which key sends, a level more or less by key, numbering the items below again, and the outline of pads, which has keys of its own.

## Implements

- `specs/model.md`: Thread, *A new line in a list begins the next item*.

## Approach

1. `client/src/lib/list-lines.ts` is a pure function from a text and its selection to the one change a new line makes, or to nothing where it is only a new line.
2. The box listens for the browser's `beforeinput` event of a new line, and not for a key. A phone's keyboard may not name its key, and the keys that send never cause the event.
3. The change is made through the browser's own editing command, so its undo takes it back. Where a browser refuses the command, the text is set directly and that one change cannot be undone.

## Validation

- [x] Bullets, numbers with either sign and checkboxes go on, with their indent. A checked box goes on as an open one.
- [x] An empty item loses its marker, and an indented one goes one level out first.
- [x] An item is split at the cursor, or at what is selected.
- [x] In a fenced block of code, and while an input method is composing, a new line is only that.
- [x] In a browser at 390 and 1440 wide: the box grows, Ctrl+Enter sends the text as it stands and adds no item.
- [x] In a browser, one undo takes each change back, and Tab moves the focus.

## Risks / unknowns

- **Not tried on a real phone, nor in Safari or Firefox.** The tests run in Chromium at a phone's width.

## Notes

- Tab is left alone. It is how a person at a keyboard gets from the box to the Send button.
- Shift+Enter does the same as Enter, because it makes a new line as well. Some phones also say Shift is held when they are about to write a capital.
- One level out is the indent of the nearest item above that has less, since a list under a number is often set in by three spaces. With no such item it is two spaces.
- A new line that would make the text longer than the box allows is left to the browser.

## Follow-ups

- None.
