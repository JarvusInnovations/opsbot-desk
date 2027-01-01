---
status: in-progress
depends: [your-step-card]
specs:
  - specs/model.md
---

# Plan: A text asked for with a Done can be optional

## Scope

A bot that asks for a text with `--returns` makes Done wait for it, also where the text was only a note that would help. The bot can now ask for it as optional, and a Done that waits says what for.

In: `--returns-optional`, the field of the card, what the card shows in both forms, and when to use which in the skill.

Out: more than one text on a step.

## Implements

- `specs/model.md`: Your step.

## Approach

1. `returns_optional` stands beside `returns` on the card and in what is kept of a step. That is one JSON text, so there is no migration, and a step from before reads as required.
2. The server refuses it without a label, and refuses a Done with no text only when the text is required. What looks like a credential is refused in both.
3. The item of the answer has `value: null` when nothing was given, as it has where nothing was asked for. The installed templates do not change.
4. A Done that waits can still get the focus, so that a screen reader reads why. Pressed, it goes to the field.

## Validation

- [ ] Done works with the optional field empty, and the item has `value: null`. With a text in it, the text arrives.
- [ ] A required text is still required, by the page and by the server.
- [ ] A Done that waits says "Enter <label> first", on the card and as its description.
- [ ] What looks like a credential is refused in both forms.
- [ ] `--returns` and `--returns-optional` together are refused, and the field without a label as well.
- [ ] A step from before this reads as required.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

## Follow-ups
