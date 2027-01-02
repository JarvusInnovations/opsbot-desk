---
status: planned
depends: [pad-editor, calendar-reader]
specs:
  - specs/pads.md
---

# Plan: Event pads

## Scope

The day screen lists the day's events, and each opens a pad of its own.

In: the list of events on the day screen, with its age when stale and what it says of an account that could not be read; opening an event's pad; one pad for each occurrence of an event that repeats; a pad following its event to a new day; the pad of a cancelled event on the day it was on; event pads among the open todos and in search, with their titles.

Out: anything the calendar reader does not already give.

## Implements

- `specs/pads.md`: An event pad; The day screen, its events; the ids of event pads in *Where pads are kept*.

## Approach

1. **The id.** `<calendar key>--<event id made safe>`, and for an occurrence `--<date>` of the start it was first seen with. The page makes it from the event, and the server checks it against the event it is sent on a first save.
2. **The first save** of an event pad carries the event, and the record takes `calendar`, `event`, `first_start`, `start` and `title` from it.
3. **Following.** When the mirror of a day changes, the server looks up the event pads of its events and brings `start`, `title` and `cancelled` up to what was seen. That is a commit by the Desk, and changes no body.
4. **Finding.** The pads a day shows are those whose `start` is on it, by an index over that field. The day screen lists the events of the mirror, each with its pad if it has one, and then the pads of that day whose event the mirror does not have: cancelled ones, with the title last seen.
5. **A pad whose event is gone from the mirror without a word** stays on the day of its `start`, and is listed there like a cancelled one without the word cancelled.
6. **The list of events is there** ([`calendar-reader`](calendar-reader.md)): `useCalendarDay` keeps a day for as long as it is shown, and `DayEvents` shows it. It leaves cancelled events out.
7. **The way there from elsewhere.** An open todo and a search hit of an event's pad lead to it. `padPath` in `client/src/lib/days.ts` gives their address, and gives none for an event's pad until then (from `pad-editor`).

## Files

- New: `client/src/pages/EventPadPage.tsx`, `server/test/event-pads.test.ts`.
- Changed: `server/src/pads.ts`, `server/src/routes/pads.ts`, `server/src/calendar/follow.ts`, `client/src/pages/DayPage.tsx`, `client/src/components/DayEvents.tsx`, `client/src/components/TodoList.tsx`, `client/src/App.tsx`, `e2e/src/pads.test.ts`, `e2e/src/shots-pads.ts`.

## Validation

- [ ] The day screen lists the day's events in order, each with its calendar, and says "as of" with the age when the mirror is stale.
- [ ] In a browser, a change at the stand-in for Google shows on the open day without a reload (deferred from [`calendar-reader`](calendar-reader.md)).
- [ ] With the integration off there is no events section, and the pad and the calendar work.
- [ ] An event opens a pad that saves as a record with the event's fields, in the folder of its start.
- [ ] Two occurrences of an event that repeats have two pads.
- [ ] When an event moves to another day, its pad is opened from the event there, the record's path is the same, and its `start` is the new one.
- [ ] When an event is cancelled, the day it was on still lists its pad, with its title and the word cancelled.
- [ ] Two calendars with the same event id have two pads.
- [ ] An event pad's open todos are in the view with the event's title, on the day that shows the pad.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **How Google names an occurrence.** Its own id for one already carries the original start. If that holds for every case, the date in the pad's id is only for reading.
- **An occurrence that moves before its pad is made** has its new start as the first one seen. That is what the id says, and it is fine.
- **The index over `start`** reads every event pad's fields when it is first built. Watch it once there are thousands.

## Notes

## Follow-ups
