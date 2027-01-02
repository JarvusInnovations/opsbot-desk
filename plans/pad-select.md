---
status: in-progress
depends: [pad-send]
specs:
  - specs/pads.md
---

# Plan: Selecting lines

## Scope

One list of what can be done to lines of a pad, for one line from its menu and for many from a bar: copy, send, move, indent, unindent, delete. Lines are moved with a line that is dragged through the outline.

In: the menu and the bar from one list; selecting with lines under each other; the six actions for many lines; moving by finger, mouse and keyboard; asking before more than one line is deleted; Undo on the page.

Out: collapsing branches, moving lines to another pad, and any change to how a pad is saved.

## Implements

- `specs/pads.md`: Selecting lines; Moving them; what *Send to the bot* says of choosing.

## Approach

1. **The lines** are changed by functions that know of no browser (`client/src/lib/arrange.ts`), each from an outline and the selected ids to another outline. They take the top line of each selected branch, so nothing is acted on twice.
2. **The list** is in `client/src/lib/line-actions.ts`: a name, a drawing, whether it can be done, and what it does. The menu and the bar are both made from it.
3. **The state** of moving, of the question before deleting and of what was just done is in `OpenPad`, beside the selection. Each change goes through `edit`, so undo, the lock, the countdown and the save are those of typing. The server is not touched.
4. **The line that says where to** lies over the list as one element, so that a drag goes on while its place changes. The places and the levels that are valid in each come from `arrange.ts`, and the heights from the page.

## Files

- New: `client/src/lib/arrange.ts`, `client/src/lib/line-actions.ts`, `client/src/components/PadActions.tsx`, `client/src/components/PadMove.tsx`, `e2e/src/pad-select.test.ts`, `e2e/src/shots-pad-select.ts`.
- Changed: `client/src/lib/choose.ts`, `client/src/lib/pads.ts`, `client/src/components/PadEditor.tsx`, `client/src/components/PadSend.tsx`, `client/src/components/RowMenu.tsx`, `design/README.md`.

## Validation

- [ ] The menu is Select line(s), a divider and the six actions, with Copy line before them where a line has others under it. The bar has the same six in the same order.
- [ ] Selecting a line leaves those under it unselected, and each action takes them along once.
- [ ] Indent moves only what has a line before it to go under. Unindent ends when the shallowest selected line is at the left.
- [ ] Copy line gives that line alone. Copy gives a nested Markdown list with boxes, and the page says so.
- [ ] Deleting more than one line asks once with the number, and Undo brings them back.
- [ ] The line is dragged by mouse and by touch, more than once, past the edge of the screen, and taken by the arrow keys. Cancel leaves the selection.
- [ ] At every place and level that is offered, the moved outline has no line more than one level deeper than the one above.
- [ ] At 390 wide and on a desktop, light and dark, nothing scrolls sideways and the last line comes clear of the bar.
- [ ] The repository's checks pass.

## Risks / unknowns

- **Not tried on a real phone or with a real screen reader.** Touch is tested as a browser sends it.

## Notes

- **A selected line can be under another selected one.** Before, selecting a line took the ones under it out of the selection, so letting it go again lost them.
- **Selected lines side by side stay side by side.** The first line of a pad cannot be indented. If the one after it is selected too, it stays as well, or it would end up under the first.
- **The first moved line is as deep as the line said.** With lines of several levels, the first can be the deeper one. It would otherwise land under a line that was not selected.
- **Copy line stays in the menu**, because Copy takes what is under a line along. Where there is nothing under it the two are the same, and only Copy is there. It gives a Markdown line, with its bullet or box, and no longer the bare words.
- **The tag of the bot** is taken off only the selected lines, and not those that go along, since each tag is on a line itself.
- **A long menu** had no room on a low window, neither under its control nor over it. It now stays in the window.

## Follow-ups

- Tracked as: a pass with VoiceOver and TalkBack, by the person who uses the Desk, once it is deployed.
