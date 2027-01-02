---
status: done
depends: []
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
pr: 8
---

# Plan: Message stages

## Scope

Show the person where their message is from the moment it is sent, and what the bot is doing. Before this, nothing showed between sending and the bot's first live step. That can be minutes when the loop is busy, and it looked broken.

In: the stage line under the person's message, the presence line at the top of the Desk, the store and routes behind them, and the loop-side pieces that report.

Out: progress inside the bot's work, which live steps show already; a history of what the bot was doing.

## Implements

- `specs/model.md`: The stages of a message; What the bot is doing.
- `specs/architecture.md`: Stages and presence; the cycle begin, cycle end, heartbeat and waker rows of the loop table.
- `specs/principles.md`: 8.

## Approach

1. Store: a second migration adds the stage and its times to messages, and a table with one row for presence. Messages from before it have no stage.
2. Routes, for the bot only: `PUT /api/bot/presence` and `POST /api/bot/stages`. The person reads stages with the messages and presence with `/api/me`. Each change is a notice in the live feed.
3. Loop side: `presence` in the skill's command, two cycle scripts, `reading` from the heartbeat script, and `delivered`, `asleep` and the end of a quiet check from the waker.
4. Client: both lines, with the words worked out in one module from the stage, the presence and the time.

## Validation

- [x] A message moves through sent, delivered or waiting, and reading, live and without a reload. A reload shows the current stage. The first step takes the line's place.
- [x] A stage never moves back, on the server or on a page whose fetches cross.
- [x] A message that arrives while the bot is busy says so, with the bot's words. One that arrives while it sleeps says the bot is being woken.
- [x] A bot that goes quiet is shown as not heard from, and never as working.
- [x] The waker follows the kit's sleep file and cycle lock, a check that found nothing included.
- [x] The cycle scripts exit 0 with a note on stderr when the Desk is down or the skill is gone.
- [x] The person's identity cannot write a stage or presence.
- [x] A store from the version before opens in place and passes its integrity check.
- [x] Both lines fit a phone 390 wide, and the presence line stays above an open thread.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The kit's files.** The waker reads two files the kit names in its documentation. If the kit renames them, `asleep` and the end of a quiet check stop being reported, and the state goes stale after its time.

## Notes

- The kit runs the end scripts only when a check found something. Begin and end scripts alone would have left the bot shown as working after every quiet check.
- On a fast cycle the kit runs only begin scripts whose name ends in `.fast`. Node refuses to run a file with an ending it does not know when a `package.json` above it says `module`, so the two cycle scripts are shell scripts.
- All the pieces were run in a throwaway bot with the kit's own core: a quiet check, two fast cycles started by messages, a cycle end, and a sleep file written by hand. They have not run with a live session, or through a sleep the kit began itself.
