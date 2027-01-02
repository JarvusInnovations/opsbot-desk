---
status: done
depends: [open-items-drawer]
specs:
  - specs/model.md
pr: 28
---

# Plan: Short names in the drawer

## Scope

A pull request or an issue in the drawer of a chat showed only its title, so a person who knows it by its number could not find it there.

In: its short name before the title, in the drawer.

Out: the card and the links in the conversation, which have it already, and what needs the person, where no pull request or issue ever is.

## Implements

- `specs/model.md`: The drawer, under *What is open in a thread*.

## Approach

1. The words of a row have the short name apart from the title. It is the name the links in the conversation use.
2. The title alone is cut. A name that leaves it no room, as one of a repository without a tag can, has the title below it.
3. A screen reader hears the name right before the title, and then how the item stands.

## Validation

- [x] A pull request and an issue show their short names, with the tag or with `owner/repository`.
- [x] The name is never cut, at 390 and 1440 wide, in light and dark.
- [x] An item without a title shows its name once.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- How an item stands was said between its name and its title, and is said after both now.

## Follow-ups

- None.
