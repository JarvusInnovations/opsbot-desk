---
status: done
depends: [thread-list-stage, quick-jump, bot-started-threads]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 67
---

# Plan: Chat is the place, its items are threads

## Scope

The page called one conversation a chat in some places and a thread in others. Call it a thread everywhere it is named, and keep Chat for the tab and its screen.

In: the words on the page, in notifications, in what the server answers, in the skill's help, output and documents, in the heartbeat's items, and in the specs and the plans that are still open.

Out: identifiers, routes, fields, error codes, commands and flags, which keep their names. Comments in the code. Plans that are done, decision records and the design drafts, which stay as they were written.

## Implements

- `specs/model.md`: Thread, and the wording everywhere else.
- `specs/architecture.md`: the wording.

## Approach

1. The rule is one line where the thread is defined.
2. Each string is changed where it stands. No layer for words is added.
3. One unit test reads the sources of the page, the server and the skill, and fails on a line outside a comment that calls one conversation a chat.

## Validation

- [x] The list, the box and the button that start a thread, the sheet that sends from a pad, the quick jump, the archive and the cards say thread. The tab and its screen say Chat.
- [x] What the server and the skill say to the bot names a thread.
- [x] The links between the sections of the specs and of the skill lead where they did.
- [x] The unit test fails when one of the old strings comes back.
- [x] At 320, 390 and 430 wide the day in the header of the list is all there, also a long one.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Branches that are open meanwhile** can bring the old word back. The unit test finds it in the sources, and the specs have to be read.

## Notes

- The code `too_many_chats`, the column `chat` in the output of `owed`, and the field `chats` of the stream and project contracts are names, so they stay. So is `chat started`, which the store keeps for a task that the person started a thread from. The heartbeat's words for it are "thread started".
- The screen was called Chats in the quick jump. It is Chat there now, as in the bottom bar.
- The longer button took room from the day above the screen's name on a phone, which was cut off by a few pixels before. The button reads New there now, and the day wraps in place of being cut off.

## Follow-ups

- None.
