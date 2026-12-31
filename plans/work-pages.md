---
status: planned
depends: [structure]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Work pages

## Scope

A piece of work opens as its own page, with what it produces pinned above its conversation.

In: the work page with its header, phase and done-when; artifact tabs (plan, draft, changes, pull request, thread); the run panel with who is working, live steps, Stop and a follow-up run; the agent-runs extension; the burn extension and its quiet line; links to outside conversations.

Out: editing an artifact in the Desk. Artifacts are shown and linked.

## Implements

- `specs/model.md`: `artifacts` on an effort; links to outside conversations on a thread.
- `specs/architecture.md`: the Agent runs, Burn and Outside conversations extensions.
- `specs/principles.md`: 6, 8.

## Approach

1. An artifact is a typed reference on the effort record. Each type has a small reader that renders it.
2. The run panel reads the agent-runs extension. Stop goes through the same path as stopping a message.
3. Burn reads one source of usage, attributes it to an effort by the claim the bot made when it started work, and shows totals with no budget and no warning.

## Validation

- [ ] An effort with a plan and a pull request shows both as tabs above its conversation, and the pull request tab shows its current state.
- [ ] While an agent works on an effort, the run panel shows its current step, and Stop ends the run.
- [ ] A finished run offers a follow-up run.
- [ ] With the burn extension on, the week's three largest spenders are listed by stream and effort. With it off, no burn line is shown anywhere.
- [ ] A thread linked to an outside conversation shows the link, and nothing from that conversation is stored.

## Risks / unknowns

- **Attribution of burn** depends on the bot claiming an effort before it works. Unclaimed work is shown as unattributed, never guessed.
