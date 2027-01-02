---
status: cancelled
depends: [structure]
specs:
  - specs/principles.md
  - specs/model.md
---

# Plan: Today

## Scope

The front page: one path through the day, and the buffer behind it.

In: the daily list record and its release; the Today screen with one current item, Then, Done today and the finishing moment; the week frame and aim marks; the buffer with "Landed since" and breakers; routines landing on the Desk in place of posting to chat.

Out: artifacts and agent runs (plan `work-pages`); burn.

## Implements

- `specs/model.md`: The daily list; The buffer.
- `specs/principles.md`: 3, 4, 9.
- `specs/architecture.md`: the due script row for the list release; the wake section row.

## Approach

1. The bot composes the list before the release time from open efforts, landed items and the week's aims, mixing lanes on purpose. The record holds the order and each item's aim, and names cards and records by their ids. It copies neither (`specs/model.md`, One list, composed). Until then the bot's rank orders the records of a sheet, and only those (`records-in-the-list`).
2. Release is a due item. The page shows the release time.
3. A routine's result is written to the Desk as a landed item. The routine's own definition says whether a failing result is a breaker.
4. The finishing moment is a short animation that respects reduced motion, a filled segment, and the next item growing into place.

## Validation

- [ ] At the release time the page shows today's list with one current item, and the label says when it was released.
- [ ] Finishing the current item moves it to Done today, fills a segment and brings the next one up. With reduced motion set, nothing animates.
- [ ] Not now moves the item to the end of the list.
- [ ] An item that lands after the release appears under "Landed since" and not on the path.
- [ ] An item newly due inside 48 hours appears on the path at once, with that reason shown.
- [ ] The first list of a week opens with the week frame, and every item names an aim or upkeep.
- [ ] A routine that finds nothing wrong produces no notification and one line under "Landed since".

## Risks / unknowns

- **The mix.** How the bot orders a day is judgment. The spec says what the list must contain; the first weeks of use will say whether the order helps.
- **Aims need a source.** The week's aims come from the person. The slice needs a light way to set them.

## Notes

- Cancelled on 2027-01-01, before any of it was started. The owner decided that the front page is one page for the day, and the order of work was reversed: the front page now comes first and stands on what is built, where this plan waited for `structure`.
- Its parts went to [`front-page`](front-page.md) (the current item, Then, Done today, the finishing moment) and [`day-order`](day-order.md) (the daily list, its release, Not now, Landed since).
- Not planned any more: the week frame and aims (`specs/model.md`, *Not planned*). Not decided: whether the release holds anything back, and breakers (`specs/model.md`, *The buffer*).
