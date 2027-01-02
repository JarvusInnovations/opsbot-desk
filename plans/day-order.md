---
status: planned
depends: [front-page, contracts]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: The bot's order for the day

## Scope

The bot proposes the order of the day's path and releases it at a set time. The person can put the current item down for today.

In: the daily list as a record in the bot's repository, by its contract; the release and its time; the path in the bot's order; Landed since; Not now, written into the day's record at once.

Out: holding back any notification, which is an open question (`specs/model.md`, *The buffer*); breakers; the week's aims; Snooze (plan [`snooze`](snooze.md)); an order for what the bot owes.

## Implements

- `specs/contracts.md`: Daily list.
- `specs/model.md`: The daily list; The path, its order.
- `specs/architecture.md`: the rows for the due script and the wake section.
- `specs/principles.md`: 3, 5 and 15.

## Approach

Decisions: [0002 records through contracts](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The record** is the one of the daily list contract, with the sheet definition that `contracts` ships. The bot writes `items` with its own tools.
2. **Reading.** The server reads today's record through the reader of [`contracts`](contracts.md). A record without `released_at` is a draft, and the page does not use it. A reference that leads nowhere is left out.
3. **The release.** The time is a setting the person gives the bot. The due script prints it, so a bot that sleeps is woken. The bot composes, writes `released_at`, commits and pushes. The page has the list when the server has pulled, which it does at the end of that cycle.
4. **The order on the page.** The server composes the path as now and then sorts by the record: items the list names, in its order and with what was put down last, then the rest under Landed since by the rule of `cards.ts`. An item the list names that no longer needs the person is left out.
5. **Not now.** After the hold, the server writes an entry into `put_down` through the writer, as one commit by the person. The page has moved the item already. The bot gets an item for the change at its next check, which asks nothing of it.
6. **The skill** says how the bot composes a day: from what is open, mixing kinds, never more than the person can work down.

## Validation

- [ ] With the daily list mapped, `status` says that its contract fits, and the kit recalls the day's record at a cold start.
- [ ] Before the release the path has the order of the one rule. After the bot wrote and pushed a list with a release time, it has the bot's order, and the page says when the list was released. No command was run to tell the Desk.
- [ ] A bot that sleeps is woken at the release time by the due script.
- [ ] A record without a release time changes nothing on the page. A reference that leads nowhere is left out, and the rest counts.
- [ ] A card that arrives after the release is under Landed since and not in Then, counts in every number, and leads to its card. With a request among them that ends within 24 hours, the line says so.
- [ ] An item that was answered since the release is not in the path.
- [ ] Not now moves the current item to the end at once and brings the next one up. After the hold it is one commit by the person in the day's record. Undo within the hold writes nothing.
- [ ] A Not now works while the bot is asleep, and nothing on the page says that it waits.
- [ ] The bot gets one item for a Not now at its next check, and is not woken for it.
- [ ] When the bot rewrites the day's list in the cycle in which the person put an item down, the put-down stands.
- [ ] The next day starts without yesterday's Not now.
- [ ] Nothing about push changed.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The mix.** How the bot orders a day is judgment. The first weeks of use will say whether its order helps more than the rule does.
- **Two writers of one day.** The bot writes `items` and the Desk writes `put_down`. They are two fields, so the rule for two writers keeps both.
- **A list that goes stale.** A day on which the bot is down has no release. The path then has the order of the rule, and nothing is missing.

## Notes

## Follow-ups
