---
status: in-progress
depends: [pad-editor, calendar-reader, front-page]
specs:
  - specs/pads.md
  - specs/contracts.md
---

# Plan: Event pads

## Scope

Each meeting on the front page opens a pad of its own, for its notes.

In: opening an event's pad from the list of the day's events, which plan `front-page` puts on the front page; one pad for each occurrence of an event that repeats; a pad following its event to a new day; the pad of a cancelled event on the day it was on; event pads among the open todos and in search, with their titles; annotations on an event pad, set by a command of the skill and shown in the pad's header; a record made only to carry them.

Out: anything the calendar reader does not already give; which events are meetings and the join link, which plan `front-page` builds; what any deployment uses annotations for.

## Implements

- `specs/contracts.md`: Event pad.
- `specs/pads.md`: Annotations; An event pad; The day on the front page, its events; the ids of event pads in *Where pads are kept*.

## Approach

1. **The id.** `<calendar key>--<event id made safe>`, and for an occurrence `--<date>` of the start it was first seen with. The page makes it from the event, and the server checks it against the event it is sent on a first save.
2. **The first save** of an event pad carries the event, and the record takes `calendar`, `event`, `first_start`, `start` and `title` from it.
3. **Following.** When the mirror of a day changes, the server looks up the event pads of its events and brings `start`, `title` and `cancelled` up to what was seen. That is a commit by the Desk, and changes no body.
4. **Finding.** The pads a day shows are those whose `start` is on it, by an index over that field. The front page lists the events of the mirror, each with its pad if it has one, and then the pads of that day whose event the mirror does not have: cancelled ones, with the title last seen.
5. **A pad whose event is gone from the mirror without a word** stays on the day of its `start`, and is listed there like a cancelled one without the word cancelled.
6. **The list of events is there** ([`calendar-reader`](calendar-reader.md)): `useCalendarDay` keeps a day for as long as it is shown, and `DayEvents` shows it. It leaves cancelled events out.
7. **Annotations.** `pads annotate <event> --set <label>=<value>`, repeated, and `--unset <label>`. The server checks the limits, which this plan's first commit sets in the skill's reference, and writes the field as one commit with the bot as its author. It makes the record when there is none, from the event in the mirror, with an empty body. It does not take the lock, because it changes no line.
8. **The header** of an event pad shows the annotations under the title, each as a label and a value. A value that is an `http` or `https` address is a link.
9. **An event with notes or an annotation is shown on the front page** whether or not it counts as a meeting, a solo hold included.
10. **The way there from elsewhere.** An open todo and a search hit of an event's pad lead to it. `padPath` in `client/src/lib/days.ts` gives their address, and gives none for an event's pad until then (from `pad-editor`).

## Files

- New: `client/src/pages/EventPadPage.tsx`, `server/test/event-pads.test.ts`.
- Changed: `server/src/pads.ts`, `server/src/routes/pads.ts`, `server/src/calendar/follow.ts`, `client/src/components/DayPart.tsx`, `client/src/components/DayEvents.tsx`, `client/src/components/TodoList.tsx`, `client/src/App.tsx`, `e2e/src/pads.test.ts`, `e2e/src/shots-pads.ts`.

## Validation

- [ ] The front page lists the day's events in order, each with its calendar, and says "as of" with the age when the mirror is stale.
- [ ] In a browser, a change at the stand-in for Google shows on the open day without a reload (deferred from [`calendar-reader`](calendar-reader.md)).
- [ ] With the integration off there is no events section, and the pad and the calendar work.
- [ ] An event opens a pad that saves as a record with the event's fields, in the folder of its start.
- [ ] Two occurrences of an event that repeats have two pads.
- [ ] An event that nobody took notes on and that has no annotation has no record.
- [ ] `pads annotate` on an event without a pad makes a record with an empty body and the annotation, as one commit by the bot. The pad opens blank, with "room: 3B" in its header.
- [ ] Annotations show in the order given. A value that is a web address is a link, and any other value is shown as typed.
- [ ] One label too many, or a value that is too long or has something hidden in it, is refused, and nothing is written.
- [ ] Setting an annotation while a device holds the pad's lock works, and the text being typed there is not lost.
- [ ] An annotated event moves with its event, and stays on its day when the event is cancelled.
- [ ] A solo hold with notes is on the front page, and so is one with only an annotation. Setting one gives the bot no item and pushes nothing.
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
