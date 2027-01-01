---
status: done
depends: [attachment-open, markdown-rendering]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 13
---

# Plan: Attachments in a viewer, and pages

## Scope

On an installed app a tapped picture took the place of the app, which then had to be restarted. Show pictures and HTML over the chat, host HTML from the bot safely, and let the bot post a folder as a page. Enter makes a new line in the box.

Out: a viewer for PDF, sound or video, downloading a page, changing a page after it is posted, and answers sent from a page back to the bot.

## Implements

- `specs/model.md`: Thread, on Enter and on a tap on an attachment; The viewer; Pages.
- `specs/architecture.md`: Views; Who is let in, on a request with no origin; Stores, on pages and the backup.

## Approach

1. Client: what is open is in the address as `?picture=`, `?html=`, `?page=` or `?file=`, each a step in the history. One component picks the viewer by kind. HTML is framed with `sandbox`, and stays hidden until it has loaded.
2. Server: `/views/` and `/pages/` send files with a policy that takes the origin away. The guard lets requests with no origin reach those two routes and no others, and now looks at the origin of reads as well.
3. Pages: one request carries the list and the bytes. The files go where attachments are, each under an id, so the sweep, the nightly check, the limit, the backup and the restore cover them. Two new tables say which path is which file.
4. The manifest's scope becomes `/chat`, so a phone opens a view beside the app.

## Validation

- [x] Enter makes a new line. Ctrl+Enter, Cmd+Enter and the button send.
- [x] A tapped picture or HTML file loads no page and opens no window. Close, Escape, Back and a tap beside it lead back to the chat.
- [x] A script in a view reaches nothing of the Desk, framed and in a tab, and no request of it arrives.
- [x] With the policy reduced to the missing origin, its requests arrive and every one is refused.
- [x] A page's styles, scripts, modules, pictures and fonts load, and links between its files work.
- [x] A page is whole or absent, and one that is over a limit, leads out of its folder or holds a link is refused.
- [x] A backup holds the pages and a restore serves them. A backup from before pages still restores.
- [x] Nothing white is painted in the dark while a picture, an HTML file or a page opens.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Tried in headless Chromium only.** That an address outside the scope opens beside the installed app is how Android and iOS are documented to work. It was not tried on a phone.

## Notes

- **An installed app learns of the new scope when the phone next updates it**, which can take a day or more. Until then "open in a new tab" may still take the app's place. The viewer itself does not depend on it.
- To a browser a view is another site even to its own files. So they cannot carry `Cross-Origin-Resource-Policy: same-origin`, and fonts and modules need `Access-Control-Allow-Origin: null`.
- Links followed in a frame are in the page's own history. Close uses the browser's Navigation API to go back past them. Without that API it replaces the address, which leaves one extra step back.
- The page of standing approvals moved to `/chat/approvals`, inside the scope. Its old address leads there.
- On an approval card an HTML file stays a download. A page can look different from what is in it, and the yes is to what is in it.
