---
status: done
depends: [open-at-unread, clear-notifications, scroll-only-the-conversation]
specs:
  - specs/model.md
pr: 36
---

# Plan: The line above what is new, on coming back

## Scope

A thread that was open when the app went out of sight showed what landed meanwhile without a word, at its end, and marked it read at once. Show the line above it, as when a thread opens.

Out: a control to jump to what is new, and any change for a thread that is not open.

## Implements

- `specs/model.md`: Thread, *What lands while the app is out of sight stays unread until the person is back*.
- `design/README.md`: the rule for the line.

## Approach

1. From when the page is hidden, the open thread is away. Nothing of it is marked read, and its view does not follow the end.
2. When the page is shown again, it asks the server for the newest messages and what is unread, and only then is the thread no longer away. A phone stops a hidden page, so what landed is often not on the page yet. Where the answer does not come, it asks again.
3. If something landed since the thread was last in sight, and it was not read elsewhere, the line goes above the first of it. The hook that holds the line on opening holds it again, for whoever had the end in view.
4. Anyone else is kept at the message they were reading, also where an earlier line above it goes away.

## Validation

- [x] While the page is hidden the read mark stays, in the store and in what the page asks for.
- [x] At 390x844 and 1440x900, two messages that landed meanwhile are below a line that says 2 new, 12 to 16 pixels below the header. The window has not moved, and the thread is then read.
- [x] The same for a page that heard of nothing until it was shown again.
- [x] Whoever was further up is not moved, without the browser's own help.
- [x] Gone and back with nothing new, the line stays and the person too.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Not tried on a real phone.** The tests tell the page that it is hidden. A phone that stops the page, its network on waking, and the browser's own store of pages are untested.

## Notes

- A page in sight without the focus marks what lands read at once, as before.
- A thread opened at its line and left there, with more below, is not at its end. What lands while the app is out of sight then moves the line to the newer messages, and the person stays where they are.

## Follow-ups

- None.
