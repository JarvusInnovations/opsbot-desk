---
status: done
depends: [stage-drawings]
specs:
  - specs/architecture.md
  - specs/model.md
pr: 10
---

# Plan: Attachments that open

## Scope

On an Android phone a tapped Markdown attachment opened a tab that said only `other_site`, in the installed app and in an ordinary tab of Chrome. Let an attachment open, and make text readable without leaving the chat.

Out: drawing more of Markdown than a message does (headings, lists, tables), a viewer for PDF, sound or video, and any other change to who is let in.

## Implements

- `specs/architecture.md`: Who is let in, on what may be opened from anywhere; Stores, on attachments.
- `specs/model.md`: Thread, on a tap on an attachment.

## Approach

1. Server: a route can say that a browser may open its answer as a page. Only the attachment's `GET` does. The guard lets a navigation of a whole tab through for it, as it did for the page. The headers on an attachment were already strict enough, so they stay and are now pinned by tests.
2. Client: a text file is a link to the same chat with `?file=` in the address. A sheet fetches it and shows it. Other files carry `download`. Pictures are as before.
3. Browser tests: the stand-in for the proxy can report every opened page as another site's, which is what the phone did.

## Validation

- [x] An attachment opens in the same tab, in a new tab without an opener, from a typed address, and from another site's link.
- [x] Another site still cannot fetch, embed or frame one, and no other route under `/api` opens that way.
- [x] What opens has an origin of its own and can run nothing.
- [x] A text file is read on the page at both widths, without a second window, and its HTML is only words.
- [x] The sheet closes with its button, Escape and Back, and a reload keeps it open.
- [x] The original downloads with its name and its bytes, from the sheet and for the other kinds.
- [x] The new tests fail on the version before.
- [x] The repository's checks pass in CI.

## Notes

- **What was refused is certain, and why the phone sent it is not.** For a `GET`, the guard gives that answer only when the browser names another site as the start, and only a navigation shows it in a tab. Chromium's source gives a window opened by another app, or in a custom tab, an unknown origin, which is reported as another site. That explains the installed app. In an ordinary tab the likely path is that Chrome hands the new window to the installed app, and that was not seen on a phone. The rule does not depend on which path it was.
- Desktop Chrome reports the same tap as the Desk's own, which is why no test had met this.
- A picture on the page could open even before, out of the browser's own cache.
