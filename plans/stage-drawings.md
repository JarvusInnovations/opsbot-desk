---
status: done
depends: [message-stages]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 9
---

# Plan: Stage drawings

## Scope

Small changes after message stages: a drawing for each state, a highlight that covers no part of its row, words in the top line without the bot having to give them, one reply to several messages, and a log that says what became of each push.

Out: any new state, and words about work that is not on the Desk.

## Implements

- `specs/model.md`: Thread; The stages of a message; What the bot is doing.
- `specs/architecture.md`: the post command; Stages and presence; Live updates, on push.
- `design/README.md`: State drawings; the rule for a highlighted row.

## Approach

1. Client: the module that works out the words also names the state, and one component draws it.
2. Client: one style for a row that is a link, used by the chat list and by search. Its highlight reaches past the words into the page's padding.
3. Loop side: the heartbeat script reports `working` with the title of the chat, only when marking its messages moved one on. The cycle begin script clears the words.
4. Server: a third migration moves what a reply answers from a column of the message to a table of its own, and copies what is there. The post routes take one message id or a list. The command takes `--to` more than once.
5. Server: each try of a push is logged with its outcome. Before, only a final refusal was, so a push that the service took looked the same as one never sent.

## Validation

- [x] Every state of both lines has its own drawing, seen at phone width at three moments of its animation.
- [x] Only transform and opacity are animated, and nothing is with reduced motion.
- [x] The drawing under a message stays in one place, and the line keeps its height, while the stage changes.
- [x] A browser test of the highlight fails with the old style and passes with the new one, at both widths.
- [x] A check that brings nothing new from the Desk leaves the top line without words.
- [x] One reply to several messages is one message, is refused when any was stopped or sent again, and says which.
- [x] A store from the version before keeps what each reply answered.
- [x] An answer is pushed once, with no page open and with one, and the worker keeps quiet only for a chat that is being looked at.
- [x] A subscription and the key it was made with outlast a restart and the move of the store.
- [x] The repository's checks pass in CI.

## Notes

- A message that is printed again, because the cycle before died, gives no words the second time.
- The words stay until the cycle ends, also when the bot goes on from the Desk to something else in the same cycle. They still name only the chat.
- On a phone the open chat covers the list, and a touch screen has no hover, so there only the focus ring showed the fault.
- **One report of a missing notification is not explained.** On a deployed Desk an answer landed and no notification was seen. Nothing in the code holds a push back: a real push reached desktop Chrome on Linux with that very chat open in a tab without focus, and was shown. The log of the version before cannot say whether it was sent. The new lines will. A push cut off by a restart was dropped without a word, and now leaves a line.
