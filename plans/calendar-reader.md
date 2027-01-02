---
status: done
depends: []
specs:
  - specs/pads.md
  - specs/architecture.md
pr: 47
---

# Plan: The Google Calendar reader

## Scope

The server reads the person's Google calendars and keeps the events of each day, with no model and no bot in the path.

In: the settings; the setup step of the skill, which prints a sign-in link for each account and stores what comes back; the reader with its pace; the mirror for each day; the route that gives a day's events; the notice in the feed; how each account does, in `status` and the health answer; the list of a day's events as a part of the page, with its age.

Out: putting that list on the day screen and opening a pad from an event (plan `event-pads`); any write to a calendar; any other calendar service; how the person is told that Google ended a sign-in, which is open in the spec.

It needs nothing of the pads and can start at once.

## Implements

- `specs/pads.md`: The calendar.
- `specs/architecture.md`: a new section beside *Reading GitHub*, and a row in the table of extensions. Written in this plan's first commit.

## The contract

`GET /api/calendar/days/:date`, for the person alone, answers:

```json
{
  "date": "2027-03-14",
  "on": true,
  "read_at": "2027-03-14T13:05:00Z",
  "stale": false,
  "accounts": [{"key": "work", "state": "read", "read_at": "2027-03-14T13:05:00Z"}],
  "events": [
    {"id": "evt7f3a", "account": "work", "calendar": "work", "start": "2027-03-14T10:00:00-04:00", "end": "2027-03-14T10:30:00-04:00", "all_day": false, "title": "Trail committee", "cancelled": false, "series": false}
  ]
}
```

- `calendar` is the key of an account and a calendar together, and no two are the same: the account's own key for a calendar without a name, and `<account>-<name>` for another. `account` is the key of the account alone.
- An account's `state` is `waiting` (not read yet), `read`, `incomplete` (one of its calendars was not found), `limited`, `refused`, `expired`, `unreachable` or `unreadable` (its file is no use).
- `read_at` of the day is that of the account read the longest ago, and null when none was.
- With the integration off, `on` is false and there is nothing else.
- `series` says that the event is an occurrence of one that repeats. It and `cancelled` are not shown, and are for `event-pads`.
- The feed has `calendar.day`, with the date and nothing else.

## Approach

1. **First, how the sign-in comes back.** The link asks Google for read-only calendar access for the application the deployment's Google tooling is registered as. Find out which way of returning that application allows: to an address of the Desk's own, or to the host where the step runs, with the person pasting what the browser shows. Write down which in the spec before the rest.
2. **The settings.** `DESK_GOOGLE_CLIENT_FILE` names the file with the application's id and secret. `DESK_GOOGLE_ACCOUNTS` pairs each account's key with its sign-in file and its calendars, in the manner of `DESK_GITHUB_TOKEN_FILES`. Both files are private to the server's user. Without them the integration is off.
3. **The setup step**, `calendar setup`, copies the application's registration, prints the link for each account, stores what comes back, lists the calendars and writes the settings into `streams.desk`. It prints what it wrote and no part of a credential. On a server that is set apart it prints the settings for the person to put in place.
4. **The reader** is a module beside `server/src/references/github.ts` and follows it: one request after another for each account, a fixed limit in a minute, the version it has named in each request, a stop for as long as Google says. It asks for the six fields and nothing else.
5. **What is asked for.** The day a page asked for in the last 5 minutes, every 5 minutes. Today and the next 7 days, every 30 minutes. A past day only when it is opened.
6. **The mirror** is two tables in the conversation store: for each day and account when it was read and how that went, and the events. A day's events for an account are replaced in one step. Which day an event is on is worked out in `DESK_TIME_ZONE`.
7. **Cancelled events** are kept in the mirror with their mark for as long as Google reports them, because `event-pads` needs to see that one was cancelled.
8. **A test double for Google**, as `server/test/fake-github.ts` is for GitHub.

## Files

- New: `server/src/calendar/google.ts`, `server/src/calendar/follow.ts`, `server/src/calendar/token.ts`, `server/src/store/calendar.ts`, `server/src/routes/calendar.ts`, `server/test/fake-google.ts`, `server/test/calendar.test.ts`, `client/src/components/DayEvents.tsx`, `client/src/lib/calendar.ts`.
- Changed: `server/src/config.ts`, `server/src/app.ts`, `server/src/store/schema.ts`, `server/src/live.ts`, `server/src/backup.ts` if a table needs naming there, `skills/opsbot-desk/scripts/opsbot-desk.mjs` (`calendar setup`, `status`), `skills/opsbot-desk/scripts/desk-lib.mjs`, `skills/opsbot-desk/SKILL.md`, `specs/architecture.md`, `README.md`.

## Validation

- [x] With no settings the integration is off, the route says so, and nothing is asked of Google.
- [x] `calendar setup` prints a link that asks for read-only calendar access and nothing else, stores what comes back in a file private to the server's user, and prints no part of it.
- [x] Events of two accounts and three calendars come back as one list for the day, all-day events first, each with its account and calendar.
- [x] Only the six fields are asked for and kept. A description or an attendee in Google's answer is stored nowhere.
- [x] The open day is asked for again after 5 minutes, today and the next 7 days after 30, and a past day only when opened.
- [x] A request that finds nothing new uses the version it has. A refusal for asking too much stops that account for as long as Google says, and the others go on.
- [x] A refused or expired sign-in stops only its account. `status` and the health answer say so by account, and no part of a credential is in either, in the log or in an error.
- [x] A mirror more than 1 hour old is reported as stale, with its age.
- [x] An event at 11 pm in the Desk's time zone is on that day, whatever the host's zone is.
- [x] A change of an event is a notice for its day, is no check item, wakes nothing and is not pushed.
- [x] No request to Google is anything but a read.
- [x] A backup holds the mirror, and a store from the version before opens in place.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **How the sign-in comes back** is not known, as step 1 says. It decides whether the Desk needs a route for it.
- **The application's secret is copied.** It is the deployment's, and the copy is as private as the sign-in files. If the application is replaced, the step is run again.
- **Google ends sign-ins** of applications that are still in testing after a short time. Then every account stops, and only `status` and the day screen say so until the open question is answered.

## Notes

- The sign-in comes back by the loopback address, pasted or waited for, so the Desk needs no route for it. The two scopes are narrower together than `calendar.readonly`.
- Every test runs against a stand-in with made-up data. Nothing here has talked to the real Google yet: the first `calendar setup` of a deployment does that.
- Google gives a list of events a version and documents `If-None-Match` for a single resource, but does not say that a list answers 304. If it does not, reading works all the same and each request costs a full answer.
- Google does not take a sync token together with a range of time, so none is used.
- A cancelled event can come without its time and title. The mirror keeps those it had.
- Google ends a sign-in after 7 days while the application is in Testing, and keeps 100 for each account and application: the oldest one goes without a word.
- A feed notice has the day in a column of its own, as a pad has its key.
- The setup step writes `opsbot.json` afresh as JSON with the indentation it had, so a compact list in it is spread over lines the first time.

## Follow-ups

- Deferred to [`event-pads`](event-pads.md): the list of a day's events on a screen, and a browser test that a change at Google reaches it. Here each end is tested and the way between them is not.
- Tracked as open in `specs/pads.md`: how the person is told that Google ended a sign-in.
