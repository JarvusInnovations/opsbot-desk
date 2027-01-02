---
status: planned
depends: [front-page, records-contract]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: The bot's order for the day

## Scope

The bot proposes the order of the day's path and releases it at a set time. The person can put the current item down for today.

In: the daily list as a record of the bot's, with a sheet definition in the skill and its place in the mapping; the mirror, filled by the script of `records-contract`; the release and its time; the path in the bot's order; Landed since; Not now, as a change of the person's that is pending until the bot has written it; the pending state, built here for the first time.

Out: holding back any notification, which is an open question (`specs/model.md`, *The buffer*); breakers; the week's aims; Snooze (plan [`snooze`](snooze.md)); an order for what the bot owes.

## Implements

- `specs/model.md`: The daily list; What the bot keeps, for the daily list; Pending; The path, its order.
- `specs/architecture.md`: Efforts, streams and the daily list; the rows for structure commands, the due script and the wake section.
- `specs/principles.md`: 3 and 5.

## Approach

Decisions: [0002 the bot keeps structure](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record.** One record for each day in a sheet of the bot's: the date, the items in order, each a reference to a card (`thread`, `card`) or a record (`sheet`, `id`) with one optional line of why, when it was released, and what was put down. The skill brings the definition. The wire format of the telling is set in this plan's first commit, in `specs/architecture.md`.
2. **The telling.** The daily list is a kind in the mapping of [`records-contract`](records-contract.md), and its script tells the Desk of a day's list at the end of the cycle in which the bot wrote it. `records sync` by hand is the same call. A reference that leads nowhere is left out and named in the answer. The mirror is tables of the conversation store, with when it was last told.
3. **The release.** The time is a setting the person gives the bot. The due script prints it, so a bot that sleeps is woken. The bot composes and writes `released_at`, and the end of that cycle tells the Desk. The page shows the list as released only then.
4. **The order on the page.** The server composes the path as now and then sorts by the mirror: items the list names, in its order, then the rest under Landed since by the rule of `cards.ts`. An item the list names that no longer needs the person is left out.
5. **Not now.** The page moves the item to the end at once and shows it as pending. After the hold, the server writes a row and an item for the bot, `desk:day:<date>:put-down:<n>`. The bot writes it into the day's record, and the telling at the end of that cycle settles the row.
6. **Pending, once.** The row, its stages and how it is settled are one module, so that `streams` and `efforts` use the same.
7. **The skill** says how the bot composes a day: from what is open, mixing kinds, never more than the person can work down.

## Validation

- [ ] The sheet definition is in the skill, and a record written by the bot is recalled by the kit at a cold start.
- [ ] Before the release the path has the order of the one rule. After the bot wrote a list with a release time and its cycle ended, it has the bot's order, with no command run to tell, and the page says when the list was released.
- [ ] A bot that sleeps is woken at the release time by the due script.
- [ ] A telling that is not whole changes nothing. A reference that leads nowhere is left out and named, and the rest counts.
- [ ] A card that arrives after the release is under Landed since and not in Then, counts in every number, and leads to its card. With a request among them that ends within 24 hours, the line says so.
- [ ] An item that was answered since the release is not in the path.
- [ ] Not now moves the current item to the end at once, shows it as pending with the words that it waits for the bot, and brings the next one up.
- [ ] The bot gets one item for a Not now and writes it to the day's record. After that cycle's telling the page shows it as written. Undo within the hold sends nothing.
- [ ] With the bot not heard from, a pending Not now says so and since when, and is never shown as written.
- [ ] The next day starts without yesterday's Not now.
- [ ] The page shows when the Desk was last told of the day's list, and says so plainly once that is too old.
- [ ] On a server that is set apart all of this works, and the server has opened no file of the bot's repository.
- [ ] Nothing about push changed.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The mix.** How the bot orders a day is judgment. The first weeks of use will say whether its order helps more than the rule does.
- **A cycle of latency.** A Not now is written at the bot's next cycle. The page moves the item at once, so the wait shows only in the pending words.
- **A list that goes stale.** A day on which the bot is down has no release. The path then has the order of the rule, and nothing is missing.

## Notes

## Follow-ups
