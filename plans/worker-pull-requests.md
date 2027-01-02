---
status: done
depends: [worker-status, references-and-asks]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 74
---

# Plan: The pull requests of a worker on its card

## Scope

A pull request that a worker opened was in the thread only when the bot remembered to name it in a message. Let it come to the worker's card without the bot's memory.

In: pull requests and issues on a worker, from its report, from its branch and by command, and the same card and following as for one that a message names.

Out: a button to merge on those cards, a merge that follows from a report, and hooks of other harnesses.

## Implements

- `specs/model.md`: Work; References.
- `specs/architecture.md`: Work; Reading GitHub.

## Approach

1. A table from a worker to the rows that mentions have already. One view says in which threads an item is, by a message or by a worker, so that following, notices and the thread's list need no second way.
2. The hook reads whole addresses out of a report and sends those alone. The server checks them by a rule of its own.
3. The hook reads the branch from git's files, where an event is in a worktree that is not the bot's checkout.
4. The server looks for the pull request of a branch with the readers, limits and pace it has for references, and stops once it found one.
5. `work start`, `work link` and `work unlink` take `--pr`, and the first two `--repo` and `--branch`.

## Validation

- [x] A report that names a pull request puts its card under the worker's, and no message is made.
- [x] Look-alike addresses, other hosts and addresses with more after the number are refused, in the hook and on the server.
- [x] No other word of a report leaves the hook.
- [x] A branch's pull request is attached once, and is not looked for again. It is looked for at the end of the worker and for 30 minutes after.
- [x] A worker has 10 at most.
- [x] An item of an owner without a token is kept and shown, and never asked for.
- [x] One that a message names too is in the thread's list and in the drawer once.
- [x] One that was taken off stays off when a later report names it.
- [x] The bot's branch goes before the hook's.
- [x] A store from the version before opens in place.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **A report can name a pull request that is not the worker's own**, such as one it compares with. It gets a card all the same, and the bot can take it off.
- **Most workers are not isolated by the harness.** The branch of one that works in a leased worktree is known only from the files it writes, so the bot is asked to say it at the start.

## Notes

- Under Claude Code 2.1.358 a subagent that the harness isolated had its worktree as `cwd` in `SubagentStart`, `PreToolUse`, `PostToolUse` and `SubagentStop`, while `CLAUDE_PROJECT_DIR` stayed the session's checkout. `SubagentStop` had its last words in `last_assistant_message`.
- The worktree can be on a name the harness made up until the subagent makes its branch, so the hook's later word counts.

## Follow-ups

- None.
