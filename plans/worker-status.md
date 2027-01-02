---
status: in-progress
depends: [work-cards, owed-workers]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: A worker's card follows its real state

## Scope

A card said finished at a worker's first stop, also when the worker only waited for a test run it had started, and it stayed so when the worker was given more to do. Let the card follow the harness: waiting, running again, finished at the last report, stopped when it was stopped or died.

In: the events the hook listens to, the order of reports on the server, the card's two new lines, the same card opened again, and what `status` says of the hook.

Out: workers of other harnesses, and a history of a worker's runs.

## Implements

- `specs/model.md`: Work.
- `specs/architecture.md`: Work.

## Approach

1. The hook says what it saw, with the time. It decides only what the harness's event needs to be read for, which is whether a stop leaves work of the subagent's own under way.
2. The server has one function for how a worker stands after a report, without a database, so that every order can be tested.
3. `work start` with a key that ended in the same thread opens that card again.
4. The hook's settings list more events. Until the person adds them, the two that were there already tell a wait from an end, and a step opens what was closed too early.

## Validation

- [ ] A stop with work of its own under way shows as waiting, and says on what.
- [ ] A final report, or a stop with nothing under way, shows as finished.
- [ ] More work opens the same card, with its links, and says when.
- [ ] A worker that was stopped, died, or is gone with its session shows as stopped.
- [ ] Reports that come twice or in another order leave the card the same.
- [ ] `work start` and `work end` still open and close by hand.
- [ ] The hook never holds up or fails a tool, and `status` shows its last problem and the events it is not wired up for.
- [ ] A store from the version before opens in place.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A harness without a final report.** Claude Code gives a subagent the tool for its report only in auto mode. Elsewhere a stop with nothing under way is the end.

## Notes

## Follow-ups

