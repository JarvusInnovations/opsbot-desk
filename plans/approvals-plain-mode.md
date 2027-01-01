---
status: done
depends: [approvals]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 16
---

# Plan: Approvals in plain mode

## Scope

Approvals could be turned on only where the server is set apart from the bot. That is too heavy to be the only way. Let a deployment that runs both as one user have them as a record, and say everywhere that this is what they are.

In: the setting with its three values, the mode on records and in answers, `--require-mode`, the words on the page, and the setup in the skill.

Out: any change to what the separate mode checks, and turning it on anywhere.

## Implements

- `specs/model.md`: Approval, *Two modes*.
- `specs/architecture.md`: Approvals, under *Joining the bot's loop*, on the mode; Stores, on where the records are.

## Approach

1. Config: `DESK_APPROVALS`. Without it, a server with any setting that sets it apart is `separate`, and every other is `off`. In the skill, `streams.desk.approvals`, with `separate: true` still read.
2. Server: one place decides what to look at for each mode. In plain mode the server makes the repository for the records itself, so the setting is all it takes.
3. Mode: written on each decision and use, and given with each answer to a claim or check. A yes is as strong as the weaker of its record and the Desk.
4. Words: one constant holds the words on the card and the sentence, for the page, the API and the command.
5. Tests: the suites for how approvals behave run once for each mode.

## Validation

- [x] Plain mode is on for a bot of the same user, with one setting.
- [x] What approvals do is tested in both modes by the same tests, in the server, the skill and the browser.
- [x] What turns separate mode off does not turn plain mode off.
- [x] The tests of the separation pass as they were.
- [x] The default is off, and a server set apart before stays separate.
- [x] `--require-mode separate` gives a plain yes exit 4, and takes nothing.
- [x] Records of decisions and uses hold the mode.
- [x] The foot of the chat list, the page, the card and `status` say the mode and what it means.
- [x] The bot's credential writes no decision in plain mode either.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Plain mode is no proof.** A program of the bot's user can answer as the person. That is the choice, and it is said.
- **Changing the mode of a running deployment** keeps the earlier answers, each with its own mode. The setup of separate mode starts with an empty repository, so none of them counts there.
