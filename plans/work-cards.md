---
status: in-progress
depends: [message-stages, stage-drawings, thread-list-stage, approvals]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Work on a thread

## Scope

The bot starts background workers for a thread's request, and the person sees nothing until the bot writes. Show each worker as a card on the thread, with a status that comes from the bot's harness and not from its model.

In: the work itself, its card, its mark in the chat list, the commands, a hook template for Claude Code, and one question for all cards: what is open in this thread.

Out: the drawer that will show what is open, stopping a worker from the page, a history of steps, and wiring the hook up anywhere.

## Implements

- `specs/model.md`: Work; What is open in a thread.
- `specs/architecture.md`: Work, under *Joining the bot's loop*; Live updates, on steps.

## Approach

1. Store: one table for work, and a card on a message that refers to it, exactly as an approval request has one. The card is read with its message, so the page needs no second way to get it. The reading of a card and the adding of one are each in one place now.
2. What is open: one small module says for every kind of card when it is open. `GET /api/threads/<thread>/open` lists them by kind.
3. Feed: two types of notice, one for a step and one for everything else. One module holds steps back to one notice a second, and ends what was silent for a day.
4. Page: the card is one more kind in the same switch. A step fetches one message and moves the time on the chat's row, without asking for the list.
5. Skill: `work start`, `work event`, `work end`, `work list`, and the hook, whose reduction of a tool call to one line is a module with its own tests.

## Validation

- [ ] A worker starts, takes steps, waits and ends, and the page follows without a reload.
- [ ] The card is under the message it names, or under the latest one.
- [ ] A start and an end can be repeated, and the bot's words about the end win over the hook's in either order.
- [ ] An event for a key with no open work exits 0, does nothing and says so on stderr.
- [ ] Thirty events in a moment are one notice, and the last of them is announced in the end.
- [ ] A long run of steps pushes no other change out of the log.
- [ ] Work never makes a thread unread, moves it, wakes the loop or is pushed, and the heartbeat finds no news in it.
- [ ] After 10 quiet minutes the card and the row say so. After 24 hours the work is stopped.
- [ ] A backup holds the work, and a store from the version before opens in place.
- [ ] The hook hides secrets, sends nothing for the session itself, and returns at once when the Desk hangs or is down.
- [ ] What is open in a thread is listed by kind.
- [ ] The card fits a phone 390 wide, keeps its height while steps go by, and stands still with reduced motion.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The harness's documentation does not say in so many words** that the id a hook gets is the one the Agent tool gives back. It was so in a run of Claude Code 2.1.358, in which the hook template sent a subagent's steps and its end to a Desk.
- **Hiding secrets is a best effort.** See the limits in `specs/architecture.md`.
