---
status: planned
depends: [projects]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Pinned work, and Stop for a worker

This plan was `work-pages`. It was revised on 2027-01-01, before any of it was started: the page of its own with tabs became a strip above the thread, and burn left it.

## Scope

What a piece of work has made is pinned above its conversation, and a worker can be stopped from its card.

In: pins on a thread, set by the bot with a command; the strip above the conversation; Stop on a worker's card, through an extension that can ask the harness; a link to an outside conversation in a thread's header.

Out: a page of its own for a piece of work, and tabs. The conversation stays the page. Editing what is pinned. A follow-up run. Burn, projects and the week's aims, which are not planned (`specs/model.md`, *Not planned*).

## Implements

- `specs/model.md`: Pinned work; links to outside conversations on a thread.
- `specs/architecture.md`: the Agent runs and Outside conversations extensions.
- `specs/principles.md`: 6 and 8.

## Approach

1. **A pin** is a row of the conversation store: the thread, and a reference, an attachment or a page that is named there. `pin` and `unpin` are commands of the skill. The strip shows each as its card shows it, in one line.
2. **The strip** is above the conversation and scrolls sideways where the pins do not fit. It is not there without pins.
3. **Stop** on a worker's card asks the Agent runs extension, which asks the harness by the worker's key. The card says that it was asked. It says stopped when the harness reports the end, as it does today. Where the extension is off, the card has no Stop.
4. **An outside conversation** is a field of the thread that the bot sets, shown as one link in the header.

## Validation

- [ ] A pinned pull request shows above the conversation with how it stands now, and follows it without a reload.
- [ ] A pinned file or page opens in the viewer from the strip.
- [ ] The conversation is in sight with any number of pins.
- [ ] Unpinning takes it off the strip, and nothing else changes. A pin pushes nothing and makes nothing unread.
- [ ] With the extension on, Stop on a running worker's card ends that worker, and the card says stopped once the harness reports it.
- [ ] With the extension off, no card has a Stop.
- [ ] A thread linked to an outside conversation shows the link, and nothing from that conversation is stored.
- [ ] It works by keyboard and with a screen reader, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Stopping depends on the harness.** Not every harness can end one worker from outside. Where it cannot, there is no Stop, and the plan says so in its notes.

## Notes

## Follow-ups
