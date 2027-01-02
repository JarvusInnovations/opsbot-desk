---
status: done
depends: [pad-editor, calendar-reader, front-page]
specs:
  - specs/pads.md
  - specs/contracts.md
pr: 68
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

- [x] The front page lists the day's events in order, each with its calendar, and says "as of" with the age when the mirror is stale.
- [x] In a browser, a change at the stand-in for Google shows on the open day without a reload (deferred from [`calendar-reader`](calendar-reader.md)).
- [x] With the integration off there is no events section, and the pad and the calendar work.
- [x] An event opens a pad that saves as a record with the event's fields, in the folder of its start.
- [x] Two occurrences of an event that repeats have two pads.
- [x] An event that nobody took notes on and that has no annotation has no record.
- [x] `pads annotate` on an event without a pad makes a record with an empty body and the annotation, as one commit by the bot. The pad opens blank, with "room: 3B" in its header.
- [x] Annotations show in the order given. A value that is a web address is a link, and any other value is shown as typed.
- [x] One label too many, or a value that is too long or has something hidden in it, is refused, and nothing is written.
- [x] Setting an annotation while a device holds the pad's lock works, and the text being typed there is not lost.
- [x] An annotated event moves with its event, and stays on its day when the event is cancelled.
- [x] A solo hold with notes is on the front page, and so is one with only an annotation. Setting one gives the bot no item and pushes nothing.
- [x] When an event moves to another day, its pad is opened from the event there, the record's path is the same, and its `start` is the new one.
- [x] When an event is cancelled, the day it was on still lists its pad, with its title and the word cancelled.
- [x] Two calendars with the same event id have two pads.
- [x] An event pad's open todos are in the view with the event's title, on the day that shows the pad.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **How Google names an occurrence.** Its own id for one already carries the original start. If that holds for every case, the date in the pad's id is only for reading.
- **An occurrence that moves before its pad is made** has its new start as the first one seen. That is what the id says, and it is fine.
- **The index over `start`** reads every event pad's fields when it is first built. Watch it once there are thousands.

## Notes

- **The screen reader criterion is open.** The keyboard half is tested in a browser at both widths. Names, roles and states are in the tests, but nobody has used it with a screen reader or on a real phone.
- **Annotations are a list and not a table of keys**, which the contract had said. gitsheets sorts the keys of a record when it writes it, so a table could not keep the order given. The spec is changed.
- **The server makes the id, and not the page.** An occurrence that moved would get another id from its new start, so the page cannot know the name of a pad that is there. Each event of a day comes with the key of its pad. On a first save the server still checks the key against the event it is sent.
- **The version of an event pad is that of its text alone.** The record also changes when its event moves or gets an annotation. With the version of the file, the text typed meanwhile would have been refused as out of date. Day pads keep the version they had.
- **Following is tried at each reading of a day**, and not only when the mirror of it changed, so what could not be written while pads were off is made up for. A start that is the same moment written otherwise is no change.
- **A cancelled event changes nothing but `cancelled`**, because Google can send one without its start and title.
- **The way in is the whole row**, with "Add notes" or the number of lines in it, and the notes are a page of their own at `/chat/event/<id>?day=<day>`. Where there is a keyboard the cursor is put in the outline at once.
- **The limits**: 6 annotations, 30 characters for a label, 300 for a value, one line, nothing hidden, and no `=` in a label. Emoji that are joined from several have a hidden character in them, and are refused.
- **The bot names an event by Google's id**, with `--calendar` where several have it. The command does not tell the bot the title, because the calendar is for the page. It works only for an event the server has read, or one with a pad.
- **When the bot annotates is ruled like its lines**: on the person's word, or in a routine that says so.
- **An emptied pad no longer keeps a hold on its day.** Any record did before, though none could be made from the page.
- **Two pads for one event** can come about only when an occurrence moves between two devices that each begin its first notes. Both are listed.
- **Coming back to the front page** puts the focus on the row that was left, also in the right column, and shows the day as it was until the server answered again.
- The quick jump finds an event's pad by its open todos, as the plan says for todos, and not by the event's title. Search finds the title.
- `DayPad` is now `PadPart.tsx`, which both kinds use. The browser tests are `e2e/src/event-pads.test.ts` and the pictures `shots-event-pads.ts`, in place of more in those of `pads`.

## Follow-ups

- Tracked as: a pass with VoiceOver and TalkBack, by the person who uses the Desk, once it is deployed.
