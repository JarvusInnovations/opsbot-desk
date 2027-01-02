---
status: done
depends: [decisions-card]
specs:
  - specs/model.md
pr: 43
---

# Plan: Another word for Keep

## Scope

On a card that proposes to drop things, Keep means "keep the decision to drop", and the person has to work that out for each line. The bot can now call it Drop.

In: one word for a card, in the command, on the card, in the answered state and in the text of the item. That a change is no refusal is said to the bot.

Out: another word for Change. It means "not as it stands", and what the person writes can go either way. A word for each line.

## Implements

- `specs/model.md`: Decisions to confirm.

## Approach

1. `keep_label` stands in the JSON of the card, so there is no migration. A card without it reads Keep.
2. The answer carries the word when it is the bot's own, because the function that writes the text of the item gets the answer and not the card.
3. `kept` and `changed` keep their names in the item. An item with words of the person's has a `next` that says how to read a change, which is in the installed heartbeat script.

## Validation

- [x] One or two words of at most 16 characters with nothing hidden in them, and not Change. Anything else is refused.
- [x] The control, the button, the answered card and the names for a screen reader use the word.
- [x] The text of the item uses it only when it was set, and says Changed for a change.
- [x] The item says that a change is not a refusal.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- A long word leaves the statement no room on a phone, so there the control goes below it.

## Follow-ups

- None.
