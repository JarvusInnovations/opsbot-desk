---
status: planned
depends: [snooze]
specs:
  - specs/principles.md
  - specs/model.md
---

# Plan: Everything, over threads

## Scope

One screen that says where every open thread stands: needs you, the bot's move, waiting outside, ready to archive.

In: the rule for how a thread stands, as one function in the server; the screen with four columns, and on a phone four tabs; the card of a thread; the third entry in the bar; the chip of what the bot owes in this screen's header in place of the thread list's.

Out: streams as rows, which is plan [`streams`](streams.md); projects, and a project's name on a card, plan [`projects`](projects.md); answering anything here; a column for what was settled this week; filters by project.

## Implements

- `specs/model.md`: Everything, How a thread stands and The screen, without streams; what changes in What the bot owes, in all threads.
- `specs/principles.md`: 6 and 7.

## Approach

1. **How a thread stands** is one function beside `cards.ts`, over what is open in a thread: the cards that need the person and are not snoozed, what is owed now and what each names that it waits on, open workers, open pull requests and issues, and a card that says all is done. It is asked for all threads in one query, as the list of what needs the person is.
2. **One read route**, for the person alone, gives each thread with something open: its column, a few words for what decides it, since when, and where its card leads.
3. **The screen** is at `/chat/everything`. It keeps its place on Back, as the view of what needs the person does.
4. **The chip** of what the bot owes moves to this screen's header and leads to the same view. The thread list's header keeps New thread and search.
5. It needs no record of the bot's and no contract.

## Validation

- [ ] A thread with an open ask is under Needs you. When the ask is answered and the bot owes something there, it is under The bot's move, without a reload.
- [ ] A thread where all that is owed names what it waits on, and no worker runs, is under Waiting outside. So is one with nothing owed and an open pull request.
- [ ] A thread with a worker at it is under The bot's move, whatever the promise waits on.
- [ ] A thread whose card says all is done is under Ready to archive, and leaves the screen when it is archived.
- [ ] A thread is in one column only, by the order of the rule. One with nothing open is in none, and the line that counts those leads to the thread list.
- [ ] A snoozed ask does not put its thread under Needs you. A scheduled promise decides nothing until it wakes.
- [ ] An archived thread with something open is there and says that it is archived.
- [ ] A card leads to the item that decides its place, and Back returns to the screen as it was left. Nothing can be answered on the screen.
- [ ] On a phone one column shows at a time, and each tab has its number.
- [ ] The chip of what the bot owes is on this screen and no longer in the header of the thread list. Its view is unchanged.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Waiting outside is words today.** What a promise waits on is free text on its card. The rule takes any such words as waiting outside, so a promise that waits on the person's answer can stand in the wrong column when the bot did not also ask. The skill says to ask with a card.
- **Two places for one number.** Needs you on this screen and the path of the front page count the same things. Both ask the same function.

## Notes

## Follow-ups
