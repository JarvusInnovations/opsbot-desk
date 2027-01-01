---
status: done
depends: [chat]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 25
---

# Plan: Clear the notification of a thread that was read

## Scope

A notification stayed on the device after the person had opened its thread by another way than tapping it. Take it away when the thread is read.

Out: clearing it on a device whose page is not running, which would need a push that shows nothing. Out too: a badge that counts up while the app is closed.

## Implements

- `specs/model.md`: Thread, *Reading a thread clears its notification*, and the badge.
- `specs/architecture.md`: Live updates, *A notification is tagged with its thread* and *What was read is cleared from the device by its page*.

## Approach

1. Server: a push about a message carries its thread, its id and where it landed. The tag was the thread already. The list names every thread with something unread, and how far the log went.
2. Client: the page tells the worker what is read, by the list or by the thread on screen.
3. Worker: it closes what is about that, in turn with what it shows. After it shows one, it tells a page in use, which can have read it meanwhile. A tap closes all of its thread.
4. Client: the badge counts threads. It counted messages.

## Validation

- [x] From what is unread, the right notifications are closed: not one of an unread thread, not one newer than the list, not one about the Desk itself.
- [x] In Chrome, opening a thread closes its notification and a second thread's stays.
- [x] One for a thread read elsewhere is closed at once where the page follows the feed, and otherwise when the page is shown again, gets the focus or starts.
- [x] A push for the thread on screen leaves nothing behind.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Not tried on a phone.** The tests use Chrome without a window. Android and iOS are untested.

## Notes

- Chrome loses a notification that is on its way to the screen when `getNotifications` is called. Seen in about one run in five of the browser test, while its page asked every 50 ms. So the worker does the closing, in turn, and the page never asks.
- The small browser that Playwright uses by default lists no notifications. The test for them runs in the whole one, which CI now installs.
- A window that is visible without the focus marks its thread read, as before. A notification that came before that is cleared with it.
