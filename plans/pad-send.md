---
status: in-progress
depends: [pad-editor]
specs:
  - specs/pads.md
  - specs/architecture.md
---

# Plan: Send to the bot

## Scope

Selected lines of a pad become a message to the bot, which knows what each line was.

In: selecting lines, with those under them; sending to a new thread or to one the person picks; the message with the lines quoted; what the check item says of each line; the mark on each selected line.

Out: a line becoming a task record directly, which the spec leaves out of the first version.

## Implements

- `specs/pads.md`: Send to the bot.
- `specs/architecture.md`: the heartbeat row, for a message that carries lines of a pad.

## Approach

1. **One route**, `POST /api/pads/:key/send`, takes the numbers of the selected lines, the version they were read at, the device, and a thread or none. It is refused on an older version and without the lock.
2. **The message** is the person's. Its text is the lines as a Markdown list, so the page draws the todos as it draws a task list. Beside the text it keeps `{pad, lines: [{kind, depth, text}]}`.
3. **The item** the heartbeat script prints has a `pad` field with that, so the bot does not have to read the kinds out of the text.
4. **The marks** are written in the same step: ` [sent](/chat/<thread>)` at the end of each selected line, as one commit of the pad. The message is stored first. A mark that could not be written is tried again at the next save, and the message says so nowhere.
5. **The editor** offers Send for a selection, and for the line the cursor is on when nothing is selected. Each line there is a text box of its own, so choosing several lines is made here (from `pad-editor`).

## Files

- New: `client/src/components/PadSend.tsx`, `server/test/pad-send.test.ts`.
- Changed: `server/src/routes/pads.ts`, `server/src/pads.ts`, `server/src/store/store.ts` and `schema.ts` (what a message keeps of a pad), `client/src/components/PadEditor.tsx`, `client/src/components/MessageView.tsx`, `skills/opsbot-desk/templates/heartbeat.d/24-desk`, `skills/opsbot-desk/SKILL.md`, `e2e/src/pads.test.ts`.

## Validation

- [ ] Sending two lines, one with a line under it, makes one message in a new thread with all three quoted.
- [ ] An open todo arrives as an open todo, a done one as done and a bullet as a bullet, in the message and in the item.
- [ ] The item says which pad the lines are from, and how deep each stands.
- [ ] The lines stay in the pad. Each selected one ends in a tag that leads to the thread.
- [ ] Sending into a thread the person picks posts there.
- [ ] The message wakes the bot and has its stages, as any message does. Checking a sent line off afterwards tells the bot nothing.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Two stores in one act.** The message is in the conversation store and the mark in the repository. The order in step 4 means a failure leaves a message without marks, never marks without a message.

## Notes

## Follow-ups
