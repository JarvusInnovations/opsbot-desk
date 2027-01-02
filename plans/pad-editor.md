---
status: planned
depends: [pad-records]
specs:
  - specs/pads.md
  - specs/model.md
  - specs/principles.md
---

# Plan: The pad editor and the day screen

## Scope

The person opens a day, types an outline, and it is saved.

In: the outline editor with its keys; the bar above a phone's keyboard; the two marks at the end of a line, shown as quiet tags; the save bar with its countdown, Save now and Discard; what the lock looks like on the device that holds it, on another, and on one that lost it; unsaved and discarded text kept on the device; the day screen with its calendar and the marks of days that have notes; the view of open todos, with checking off; pads among the hits of search; the way to the day screen from the chat.

Out: events on the day screen and their pads (plan `event-pads`); Send to the bot (plan `pad-send`); which screen the app opens on, which is open in the spec.

It is built against the contract in `plans/pad-records.md`, with that server faked in its tests, and can start at the same time. It merges after `pad-records`.

## Implements

- `specs/pads.md`: A pad; The day screen, without events; Saving; One device at a time; Search; Open todos.
- `specs/model.md`: a new section for the pad, the day screen and the open todos, and pads in *Search*. Written in this plan's first commit.
- `specs/principles.md`: principle 1 names the pad as the exception. The same commit.

## Approach

1. **The body is the model.** One pure module reads a body into lines (depth, kind, text, marks) and writes it back, byte for byte for a body it wrote. Every key is a function from lines and a cursor to lines and a cursor, tested without a browser.
2. **The editor** is one editable line for each line of the list, and no rich text. Marks are drawn as tags after the text and are not in what the person types. A link in the text opens as a link in a message does.
3. **The save bar** counts down 20 seconds from the last keystroke. Leaving, hiding or closing the page saves. Discard and a lost lock put the text in the device's own storage, by pad, and the pad shows it beside what is saved until the person discards it.
4. **The lock.** The page takes it when the person begins to type, renews it while they do, and gives it up when it is hidden or closed. It follows `pad.lock` and `pad.saved` in the feed.
5. **The day screen** is at `/chat/day/:date`, inside the installed app's scope. Today is worked out in the Desk's time zone, which the server gives the page. The calendar asks for the days that have notes a month at a time.
6. **Open todos** are at `/chat/todos`. Checking one off takes the lock, saves the pad, and gives the lock up.
7. **Search** shows a pad's hits with a mark of their own and leads to the pad.

## Files

- New: `client/src/lib/outline.ts` with its tests, `client/src/lib/pads.ts`, `client/src/lib/pad-draft.ts`, `client/src/components/PadEditor.tsx`, `PadKeyBar.tsx`, `SaveBar.tsx`, `PadLock.tsx`, `DayCalendar.tsx`, `TodoList.tsx`, `client/src/pages/DayPage.tsx`, `e2e/src/pads.test.ts`, `e2e/src/shots-pads.ts`.
- Changed: `client/src/App.tsx` (routes), `client/src/components/Nav.tsx`, `client/src/components/SearchSheet.tsx`, `client/src/lib/api.ts`, `client/src/lib/live.ts`, `specs/model.md`, `specs/principles.md`, `README.md` (the pictures).

## Validation

- [ ] Enter, Tab, Shift+Tab and Cmd or Ctrl+Enter do what the spec says, and so do Alt+Up, Alt+Down and Backspace at the start of an empty line.
- [ ] A body the editor wrote is read back and written again without a byte changed.
- [ ] On a phone the bar above the keyboard indents, outdents and changes what a line is.
- [ ] A link in a line opens apart from the Desk. Nothing else is formatted.
- [ ] The bar shows while there are unsaved changes and counts down from 20 seconds. A keystroke starts it again. Save now saves. Leaving the pad saves.
- [ ] Discard returns the saved text, and what was discarded can still be copied on that device.
- [ ] A second tab shows the pad read-only with the name of the first device, and shows each save as it is made. Edit here takes over, and the first tab says so and keeps its unsaved text to copy.
- [ ] The day screen opens at today in the Desk's time zone. The calendar leads to any day, and marks the days that have notes.
- [ ] The view of open todos lists them newest day first, leads to each pad, and checks one off. It says so when another device holds that pad.
- [ ] Search finds a word in a pad, marks the hit as a pad and leads there.
- [ ] Where pads are off there is no way to the day screen.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Editing on a phone.** Keys that a phone's keyboard composes do not arrive as key presses. The editor has to work from what the text became.
- **Saving as the page closes.** A browser may not let a request finish then. The unsaved text is also in the device's storage, and is offered when the pad is next opened there.
- **Option+Up on a Mac** moves the cursor by paragraphs in a text box. Here it moves the line, which is what the spec says.

## Notes

## Follow-ups
