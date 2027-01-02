---
status: in-progress
depends: [chat]
specs:
  - specs/model.md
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

- [ ] The layer covers the view of the chat for a drag with files, and not for text, a link or a picture of the page. It is the same layer across everything in the chat, and goes away on leaving, a drop and Escape.
- [ ] Of several files dropped at once, the refused ones say why in the words of the attach button, and the others are attached. Nothing is sent, and the box has the focus.
- [ ] A folder is refused with a plain message.
- [ ] A file dropped on the chat list, or on a web page from the bot, opens nothing and attaches nothing.
- [ ] The box for a new chat, and the view that starts a thread about a record, take files.
- [ ] A pasted picture is attached, and pasted words are left to the browser.
- [ ] At 390 wide the boxes are as they were.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Only tried in Chrome on Linux.** The order of the events is the standard's, and nothing relies on what Safari leaves out of them.
