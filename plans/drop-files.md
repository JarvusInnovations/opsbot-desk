---
status: done
depends: [chat]
specs:
  - specs/model.md
pr: 53
---

# Plan: Files dropped on a chat

## Scope

Files can be dragged from the computer onto a chat, and are attached to the message that is being written there. So are files that are pasted into its box.

Out: new limits or another way to upload, whole folders, and a drop on a row of the chat list for that chat.

## Implements

- `specs/model.md`: Thread, *Files can be dropped on a chat, or pasted into its box*.
- `design/README.md`: the layer over a chat.

## Approach

1. One follower of drags for the page, on the window. It refuses files wherever nothing takes them, so the browser never opens one.
2. A chat's view registers itself as a place that takes files. The layer over it is a sibling of what is there, and its last child.
3. What is dropped goes to the call that the attach button makes, with the same uploads, limits and words. Folders are named to that call, which refuses them.
4. A paste goes the same way, as it did, and now tells a folder apart.

## Validation

- [x] The layer covers the view of the chat for a drag with files, and not for text, a link or a picture of the page. It is the same layer across everything in the chat, and goes away on leaving, a drop and Escape.
- [x] Of several files dropped at once, the refused ones say why in the words of the attach button, and the others are attached. Nothing is sent, and the box has the focus.
- [x] A folder is refused with a plain message.
- [x] A file dropped on the chat list, or on a web page from the bot, opens nothing and attaches nothing.
- [x] The box for a new chat, and the view that starts a thread about a record, take files.
- [x] A pasted picture is attached, and pasted words are left to the browser.
- [x] At 390 wide the boxes are as they were.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Only tried in Chrome on Linux.** The order of the events is the standard's, and nothing relies on what Safari leaves out of them.

## Notes

- A browser says what a drag enters before what it leaves. So a leave counts only when it is from what was entered last, and nothing has to be counted.
- Chrome offers a picture that is dragged within the page as a file too. A drag that began in the page is not taken. That rule is tested without a browser.
- The browser tests send Chrome's own drags with real files. Without the follower such a drop opens the file in a new tab.
- A frame gets the events of a drag and the page does not. While files are over the page, frames are passed over. A file that comes from outside the window straight onto a web page from the bot is not seen by the page first, and still opens in a tab of its own. The app stays.
- In the chat list only the box for a new chat takes files, so a drop that misses a chat does not start another.

## Follow-ups

- None.
