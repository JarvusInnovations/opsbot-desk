---
status: done
depends: [pad-editor]
specs:
  - specs/pads.md
  - specs/model.md
pr: 58
---

# Plan: The day's header holds still, and what a new line is

## Scope

Two things from the first days of use. The controls in the header of the day screen moved from day to day. And a new line took more from the one before it than is wanted.

Out: any other change to the day screen, which becomes a part of the front page later. The header is a component of its own, so that page can use it.

## Implements

- `specs/pads.md`: A pad, *A new line is what the line before it was* and *An empty todo that is indented or outdented becomes a bullet*; The day screen, from *The header holds still* to *A day is called today only while it is*.
- `specs/model.md`: The pad, its header.

## Approach

1. **One arrangement.** `DayHeader.tsx` has a row for the word and the status, one for the date and one for the controls. Nothing in it wraps or is left out. On a narrow phone the date is set smaller, so the longest one fits.
2. **Notices leave the flow above the outline.** The one about the lock takes the place of the save bar. The one about the connection goes under what scrolls, on every screen that is one column.
3. **The room of a scroll bar is kept** where the column is centered, so a long pad stands where a short one does.
4. **Today is apart from the day that was opened.** Which day is today is looked at each second and at each press. The day that is shown changes only when the person goes somewhere or the page comes back into view.
5. **The outline's rules** are in `outline.ts`: one for what is new after a line, and one for an empty todo that moves.

## Validation

- [x] The controls, the date's line and the top of the outline have the same boxes at 390 and 1440 wide, at 320 and at 762, for the longest date and the shortest, for today, for a long pad, and through every state: unsaved, saving, saved, read-only and offline. So do the controls after Discard and after another device took the pad.
- [x] A page left open past midnight calls its day yesterday and keeps what was typed. Today then leads to the new day, also when no timer of the page ran since.
- [x] On today, Today goes to the top of the pad and changes no address.
- [x] Each rule for a new line and for an empty todo is tested on the outline, and by key and by the phone's bar in a browser. One undo takes each back.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Fonts differ.** The size of the date on a narrow phone is set by the widest font at hand. A wider one would reach into the margin, and would still not wrap.

## Notes

- "Editing here" was under the outline and is in the header now. There is no word for "saved": the save bar goes away, as before.
- What was discarded, or not saved when another device took the pad, is still shown above the outline and moves it down. The header does not move. Under a long pad nobody would see it.
- An empty todo that cannot be indented stays a todo, because nothing was done to it. One with only a mark at its end is not empty.
- The header scrolls with the pad, as before. A day with more text than fits opens at its end on a wide screen, where the cursor goes, so its header is then out of view.
- After a step to the day before or after, the focus is on no control, because the screen is made anew for each day. It was so before.
- No real phone was used, and nobody has used it with a screen reader.

## Follow-ups

- None.
