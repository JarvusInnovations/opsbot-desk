---
status: in-progress
depends: [message-stages, thread-list-stage, approvals, references-and-asks]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Stages of an answer on a card

## Scope

After the person answered a card, nothing showed that the bot had it. They could not tell whether anything was happening or whether they had to write a message as well. Give an answer the stage line a message has, on the card and in the chat list.

In: the stages of an answer, the scripts of the loop that report them, naming an answered card with `--to`, the line on the card.

Out: a line for a withdrawal or for the end of a standing approval, which the bot does nothing about.

## Implements

- `specs/model.md`: The stages of a message, on an answer; Thread, on what a post names and on Stop; Ask; Approval.
- `specs/architecture.md`: Stages and presence; Approvals, on the item of an answer.

## Approach

1. Store: one table for the stage of each answer, by the id of its approval request or ask. It is not kept on the message, because a message can have several asks answered at different times. The route, the rule for waiting and the way forward are those of messages.
2. A post may name the message with the card. It is about the answers on it that the bot has read, and takes their lines away, in the chat and in the list.
3. The order in the chat list is by when a thing was sent: an answer may be younger than messages below its card.
4. Loop: the waker marks an answer delivered, and the heartbeat script marks it reading and counts it among the chats being read. The item's `reply` names the card.
5. Client: the line is one component, under a message and at the foot of an answered card.

## Validation

- [ ] An answer goes through sent, delivered or waiting, and reading by the calls that are there for messages, driven by the installed scripts.
- [ ] The first step or the answer takes the line away, and a stop holds for it.
- [ ] The chat list shows an answer in progress, also on a card older than the latest message.
- [ ] Each of several asks on one message shows its own stage, and a stop on one leaves the others.
- [ ] A withdrawal and the end of a standing approval show nothing, and no stage makes a chat unread or is pushed.
- [ ] A store from before this moves up in place, and old answers show no line.
- [ ] Light and dark, 390 and 1440 were looked at.

## Risks / unknowns

- **The installed waker and heartbeat script have to be updated with the app.** With the old ones an answer stays at Sent until the bot posts with the item's `reply`.
- **A post without `--to` is now refused in a chat the bot started once the person has answered a card there.** Without it, a stop could be walked around. The refusal says what to name.
