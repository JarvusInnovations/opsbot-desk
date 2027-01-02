---
status: done
depends: [chat, archive-threads, thread-links, thread-title-and-icon]
specs:
  - specs/model.md
  - specs/architecture.md
  - specs/principles.md
pr: 50
---

# Plan: The bot starts a chat

## Scope

What the bot finds that is new lands in a chat about something else, because only the person was meant to start one. Let the bot start a chat, within limits that keep the list the person's.

In: who started a chat and the mark for it, the key of a topic, the chat it grew out of with the line there, the limit for 24 hours, and `new` in every command that posts.

Out: any change to who may archive, name or write in a chat. A bot that merges chats.

## Implements

- `specs/model.md`: A chat the bot starts; what it changes in Archived threads and What is open in a thread.
- `specs/architecture.md`: Chats the bot starts.
- `specs/principles.md`: principle 1.

## Approach

1. A table with one row for each chat the bot started: when, the key, the chat and the message it grew out of. The migration fills it for the chats whose first message is the bot's.
2. One function in the store starts a chat around a first message: it refuses what was stopped, gives back an open chat with the key, holds to the limit, and then makes the chat, the message and the line in one transaction. A post and an approval request both go through it.
3. The line is a card of a kind of its own on a message of the chat it came from.
4. `post new` was there. It gains `--topic` and `--from`, and the four commands for cards take `new` the same way.
5. The page shows the mark in the row and in the header, the chip in the header, and the line.

## Validation

- [x] A chat cannot be started without a title, a key and a first message, and a live step is not one.
- [x] A first message that is refused leaves no chat, no line and no use of the limit.
- [x] Every kind of card, a file and an approval request work as the first message.
- [x] A key that an open chat has gives back that chat and posts nothing. After archiving it is free.
- [x] The seventh chat in 24 hours is refused with the limit and the time in words, and the limit can be set.
- [x] The chat names where it grew out of, and that chat has the line under the right message. The line is no news.
- [x] It arrives unread with the usual notification, and the open page stays where it is.
- [x] The mark is in the list and the header, in light and dark, at 390 and 1440 wide.
- [x] A store from the version before opens in place, and knows who started each chat.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **A bot with the older skill does not send the key**, and its `post new` is refused until the skill is updated with the server.

## Notes

- `post new` was there and took a title, with no key, no mark and no limit. So the commands for cards take the same word, and there is no second command that starts a chat.
- A key is looked up and not kept unique by the table. An archived chat can come back after another took its key, and that must never fail the message that brings it back.
- The line is a card and no message. As a message it would have been unread, brought the chat back from the archive, and needed something to answer.
- A chat that is given back is not checked against the limit, since nothing is made.
- The mark in the list was words at first. They went to a second line on a phone, and each row has to be as high as the others.

## Follow-ups

- None.
