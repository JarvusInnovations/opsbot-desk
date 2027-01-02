---
status: in-progress
depends: [archive-threads, thread-title-and-icon, pad-editor]
specs:
  - specs/model.md
---

# Plan: Quick jump

## Scope

A palette on Cmd+K or Ctrl+K that leads to a chat, a day, a screen or an open todo by what it is called, with the ranking the person asked for.

Out: searching what was said, which stays with the search screen. Commands that do something. Any change to the screens themselves, one of which is about to move.

## Implements

- `specs/model.md`: *Quick jump*, and the pointer to it under *Thread*.
- `design/README.md`: how it looks.

## Approach

1. **The ranking is one pure function**, `rank` in `client/src/lib/jump.ts`: the typed text and what can be gone to in, groups of rows out. It knows no clock, no store and no page. Its test is a table of cases.
2. **The titles** come from `GET /api/threads/titles`. The chat list holds 50 chats, so it alone could not keep the rule for the first row. The answer has the same `as_of` as the list, and whichever of the two is newer wins.
3. **The screens** are the routes in `App.tsx` that have a name in their `handle`. The palette gets the routes and holds no address.
4. **The shortcut** is heard on the window before anything on the page hears it, so no editor has to know of it.
5. **The chats visited last** are in `client/src/lib/visits.ts`, in `localStorage`.
6. **The palette** is a modal `<dialog>`, which keeps the focus in it and gives it back.

## Validation

- [ ] The order is pinned by a table of cases: the first-row rule against a newer close match, an archived exact match against a close match that is not archived, ties, nothing typed, and a title that has the text twice.
- [ ] Ranking 5,000 chats takes 20 ms or less on average, so a few hundred take one or two.
- [ ] The titles route gives every chat, archived or not, and only to the person.
- [ ] In a browser at 390 and 1440: it opens by key from the composer and from a pad and types nothing there, the first row is right, Enter goes there, and Escape gives the focus and the place in the text back.
- [ ] A chat older than the chat list shows is found.
- [ ] The keys and Enter go to the chat before, and again back.
- [ ] On a phone it opens from the lens and covers the screen, and the last row leads to the search.
- [ ] Looked at in light and dark at both widths.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A page in the viewer's frame keeps its keys.** It is apart from the Desk on purpose, so while the focus is inside one the shortcut does not reach the Desk.
- **The front page moves screens.** The names are on the routes, so a route that moves takes its name along.
