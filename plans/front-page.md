---
status: planned
depends: [needs-you-home, records-in-the-list, done-note, owed-until, calendar-reader, pad-editor]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/pads.md
  - specs/architecture.md
---

# Plan: The front page

## Scope

One page for the day, which the app opens on: the path of what needs the person, what was done today, the day's calendar events and the day's pad. It stands only on what is built.

In: the page at the root of the app's scope, first in the bottom bar; the current item with its one action; Then; Done today and the line of what the bot owes; the day's events and the day's pad on the same page, in place of the Day screen; the narrow rule for answering in place; the phone layout; the old addresses of the Day screen.

Out, each with where it lands:

- The bot's order, the release, Not now and Landed since: plan [`day-order`](day-order.md). Here the order is the one rule that `needs-you-home` built.
- Snooze and its shelf: plan [`snooze`](snooze.md). Later on a step stays where it is, on the card.
- Opening a pad from an event, and the pads of moved and cancelled events: plan [`event-pads`](event-pads.md). Here an event is a line and leads nowhere.
- Everything, streams and efforts: plans [`everything`](everything.md), [`streams`](streams.md) and [`efforts`](efforts.md). The page shows no stream, no done-when and no whose-move.
- Answering anything with words, several options or several actions from the page. Those open the card.
- A todo of a pad in the path. It reaches it only through `pad-send`.
- Any change to what is pushed or when. Everything notifies on arrival, as now.
- The week's aims, a streak, a timer on an item, a fold with a plan, burn and a list of agents. They are in the mock and are not planned (`specs/model.md`, *Not planned*).
- Moving the chip of what the bot owes off the chat list. That is plan `everything`.

## Implements

- `specs/model.md`: The front page, with The path, Answering in place, Done today and The day on the front page; Pads; what changes in What needs the person, in all threads.
- `specs/pads.md`: The day on the front page.
- `specs/principles.md`: 3 and 9.
- `specs/architecture.md`: the front page at `/chat`, in *Views*.

## The regions, and what each reads

The page has five regions, in this order. Each reads data that is there today. Only Done today needs a new read route, and nothing needs a new table.

| Region | What it shows | What it reads |
| --- | --- | --- |
| 1. The current item | The first item of the path, large: the drawing of its kind, what it asks, why now and what waits on it, its thread's icon and title, one main action, and a quiet control that opens it | `GET /api/open?needs=you`: the first of the cards, or with no card the first record of the first sheet. For the action, the card itself as `MessageView` gets it for a thread |
| 2. Then | The next five of the same list, one line each as in `NeedsYou.tsx`, and a link to `/chat/needs-you` with how many there are in all | The same answer. No second request |
| 3. Done today | A number, which opens to its lines. Under it the line of what the bot owes and what is scheduled next | New: `GET /api/done?day=<date>`. The line of what is owed reads what `OwedChip.tsx` and the view at `/chat/owed` read |
| 4. The day's events | The merged list of the day, all-day events first, with its age when stale and what it says of an account that could not be read | `useCalendarDay(date)` and `DayEvents.tsx`, as `calendar-reader` left them |
| 5. The day's pad | The header of the day, the editor with its save bar and its lock, the calendar to move by | `useOpenPad(dayKey(date))`, `PadEditor.tsx`, `DayCalendar.tsx`: what `DayPage.tsx` holds today |

The line of what the bot is doing stays on top of the page, as on every screen.

## The path in this version

- **The order is the one in `cards.ts`**, then the records by sheet as `records-in-the-list` orders them. The page sorts again by its own clock, as `NeedsYou.tsx` does, because a request moves up as its end comes near.
- **The action of the current item** is decided by one function over the item, used by the page and tested by itself:

  | The item | The action | It is sent as |
  | --- | --- | --- |
  | A record without a card | Done | The Done of `RecordRows.tsx`, with its hold, its Undo and Add a note |
  | A step with no field, or with an optional one | Done | The answer `done` of `StepCard.tsx`, with no text |
  | A step with a required field | Open it | |
  | An approval request with one action, where approvals are on | Approve | The answer of `ApprovalCard.tsx` with that action chosen |
  | An approval request with several actions, or where approvals are off | Open it | |
  | An ask with a recommended option | The option's own words | The answer of `AskCard.tsx` with that number |
  | An ask without one, and decisions to confirm | Open it | |
  | A kind the function does not know | Open it | |

- **The same code sends it.** The page calls what the card calls. There is no second route, and the server cannot tell the two apart.
- **While an answer is held**, the current item stays, with Undo and the line that runs out, as on the card. When it is written, the item goes to Done today and the next one takes its place. Leaving the page while it is held undoes it, as closing a chat does.
- **What the card shows of what is answered is on the page** before the action can be pressed, as `specs/model.md` lists it for each kind. The page uses the card's own parts for it and does not draw them anew, so a warning about letters that can pass for others, the fingerprint and the mode cannot be left out.
- **Open it** leads to `/chat/<thread>?m=<message>&c=<card>`, as a row of the view does, and Back returns to the front page.

## Done today

- `GET /api/done?day=<date>` is for the person alone. It gives, for a day in the Desk's time zone, one line for each of these that was written on it: an answer on an ask, on decisions and on an approval request, by `answered_at`; a Done on a step, from `your_step_answers`, unless a later check found it not done; a Done on a record, from `record_dones` by `at`, with the title kept there.
- It gives nothing for a Can't or a Later, for a card the bot withdrew, for a request that ended unanswered, for an answer on a card that says all is done, or for a pad.
- Each line has the kind, a few words, the thread with its icon and title where there is one, when, and where it leads.
- The page asks again at each notice of an answer or of records, as it does for the list.

## The states

| State | The page |
| --- | --- |
| Nothing needs the person | Region 1 says "Nothing needs you", with no accent. There is no Then. Done today and the line of what is owed stay. The events and the pad follow at once |
| One thing | Region 1 has it. There is no Then |
| Many | Region 1 has the first, Then the next five, and the link says how many there are in all |
| The list is not there yet | Regions 1 and 2 keep their height and say nothing. No state is guessed |
| A sheet was told more than an hour ago | Its age is said under the current item when that is a record, as the heading of a sheet says it |
| Nothing was done today | Region 3 has no number. The line of what is owed stays |
| Nothing is owed or scheduled | That line is not there |
| The calendar is off | Region 4 is not there |
| Pads are off, or the server is set apart | Region 5 is not there. The view of open todos is not there either |
| Both are off | The page is regions 1 to 3 |
| Another day is in the address | Regions 4 and 5 show that day. Regions 1 to 3 give way to one line, "3 need you today", which leads back to today |
| Approvals are off | An approval request is the current item all the same, with Open it |

## The layout

- **On a phone it is one column**, in the order 1 to 5, and the page scrolls as one. The save bar and the key bar of the pad keep their places above the keyboard.
- **The cursor is not in the pad when the page opens.** The focus is on the heading of the page.
- **From 1080px** regions 1 to 3 are the left column and 4 and 5 the right one. Each scrolls in its own place, as the rule of the design asks.
- The current item's title has the `title` token of the design, and its action is the one `go` control of the page. Done today uses `done`. Nothing else has either color.
- With reduced motion nothing moves when an item is finished.

## Addresses and the bar

- **The front page is `/chat`**, the root of the installed app's scope and its start address. Another day is `/chat?day=<date>`.
- `/chat/day` leads to `/chat`, and `/chat/day/<date>` to `/chat?day=<date>`, with a line to go to kept as it is. `/day` and `/day/<date>` lead there as they lead to the Day screen now.
- **The chat list moves to `/chat/list`**, since it had the root. On a phone that is the list, and elsewhere the list with nothing open beside it. Every other address stays: a thread, the views of what needs the person, what is owed and what is archived, a start, and the open todos.
- **The bar has Today and Chat**, in that order. Today is there whether pads are on or off. The Day entry goes.
- **The section Needs you leaves the top of the chat list**, with its "Show all". The number on each chat's row stays, and so does the view at `/chat/needs-you`, which Then leads to.

## Approach

1. Specs first: they are on this plan's planning pull request.
2. The function that decides the action, with its tests, and the read route for Done today, with its tests.
3. The page: `FrontPage.tsx`, built from the parts named above. `DayPage.tsx` gives its day to it and is no screen of its own afterwards.
4. The addresses, the bar, and the chat list without its section.
5. The browser tests, at 390 and 1440 wide.

This page reads the tasks as they are mirrored today. Plan [`contracts`](contracts.md) changes where they are read from and what a Done writes, and changes nothing on this page.

## Files

- New: `client/src/pages/FrontPage.tsx`, `client/src/components/CurrentItem.tsx`, `client/src/components/DoneToday.tsx`, `client/src/lib/front.ts` (the action of an item) with its test, `server/src/routes/done-today.ts`, `server/test/done-today.test.ts`, `e2e/src/front-page.test.ts`.
- Changed: `client/src/App.tsx`, `client/src/components/Nav.tsx`, `client/src/pages/DayPage.tsx`, `client/src/pages/ChatPage.tsx` (its address, and no section on top), `client/src/lib/days.ts`, `client/src/lib/api.ts`, `server/src/app.ts`, `README.md`, `skills/opsbot-desk/SKILL.md` where it names the Day screen.

## Validation

- [ ] The installed app and `/chat` open on the front page. The bar has Today and Chat, and Today is there with pads off.
- [ ] With three cards and two tasks open, the first by the rule of `cards.ts` is the current item, Then has the other four in the same order, and the link says 5.
- [ ] With one thing open there is no Then. With none, the page says that nothing needs the person, and the events and the pad follow.
- [ ] Done on a task from the page is held with Undo, then reaches the bot as the same item as a Done on its row. The item goes to Done today and the next one takes its place.
- [ ] Done on a step with an optional field is written as the same answer as on its card, and the card in the chat shows it with its stage line. A step with a required field only opens.
- [ ] Approve on a request with one action is written as the same decision record as from the card, with the same hold, and the bot's claim gets a yes. The page shows the action's line, what it changes, whether it is tied to an exact version, when it ends and the mode before Approve can be pressed.
- [ ] A request with two actions, decisions to confirm, and an ask without a recommended option have Open it, which leads to the card, and Back returns to the page.
- [ ] The recommended option of an ask is answered from the page, and the card shows that option as chosen.
- [ ] Leaving the page while an answer is held undoes it.
- [ ] Done today counts an answered ask, confirmed decisions, an answered request, a Done on a step and a Done on a task, each once. It leaves out a Can't, a Later and a withdrawn card. A Done that a check found not done leaves it again.
- [ ] The count is by the Desk's time zone: an answer written before midnight there is not in the next day's number.
- [ ] The line of what the bot owes says the same number as the chip, names the next scheduled time, and is gone when nothing is owed or scheduled.
- [ ] With the calendar off there are no events, with pads off no pad, and with both off the page is the path alone. On a server that is set apart there is no pad.
- [ ] `/chat/day/2027-03-14` leads to the front page with that day's events and pad, and one line that leads back to today. `/chat/day` leads to today.
- [ ] The pad on the page saves, holds its lock and keeps unsaved text as it did on the Day screen: the tests of `pad-editor` pass against the new page.
- [ ] On a phone the regions are one column in the order of the spec, the keyboard does not open when the page does, and the key bar of the pad stays above the keyboard.
- [ ] The chat list is at `/chat/list` and starts with its chats. A link to a thread, a notification and the view at `/chat/needs-you` work as before.
- [ ] A todo of the pad is in no number and no region but the pad.
- [ ] Nothing about push changed: the tests of notifications pass untouched.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The chat list's address.** The front page takes the root that the chat list had. `/chat/list` is this plan's answer, and it is the one address that moves. A bookmark of `/chat` now opens the front page, which is what is wanted of the start address.
- **A card's parts outside its chat.** The page shows parts of `StepCard`, `ApprovalCard` and `AskCard`. If a part cannot be used outside `MessageView` without drawing it anew, that kind gets Open it in this version, and the rule still holds.
- **A crowded phone.** Five regions in one column put the pad far down when much needs the person. Then shows five and no more for that reason. Whether the pad should fold is for use to say.
- **The focus.** The Day screen opened with the cursor in the pad. People who used it for quick notes lose a tap.

## Notes

## Follow-ups
