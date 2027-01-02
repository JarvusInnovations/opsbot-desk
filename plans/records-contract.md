---
status: planned
depends: [records-in-the-list, record-thread-link, done-note]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: The contract for the bot's records

## Scope

The deployment declares which of the bot's sheets holds each kind of record the Desk shows. A script tells the Desk of them at the end of every cycle, so nothing depends on the bot remembering to.

In: the mapping in the deployment's settings, for tasks, efforts, streams and the daily list; its check at `install` and in `status`; the script among the cycle's end scripts; one module of the skill that reads the mapped sheets, for the script and for `records sync` by hand; when the Desk was last told, for each kind, in every answer that carries the mirror and on the page; the plain words once that is too old; the mirror of the bot's tasks moved onto all of this.

Out: the mirrors of the daily list, streams and efforts and what the page does with them, which are plans [`day-order`](day-order.md), [`streams`](streams.md) and [`efforts`](efforts.md). This plan gives them the mapping, the script and the time of the last telling, and maps only tasks itself. The pending state, which is `day-order`. The server reading the bot's repository, which it never does.

## Implements

- `specs/model.md`: What the bot keeps: the mapping, the telling, pushed and not pulled, when the Desk was last told. What changes in Records without a card.
- `specs/architecture.md`: Efforts, streams and the daily list: the mapping, its check, the script, the time of the last telling; the rows for the mapping and the cycle end; what changes in Records of the bot's own.

## Approach

Decisions: [0002 the bot keeps structure](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The mapping** is a part of the deployment's settings for the Desk, beside what the skill already reads there. For each kind: the sheet, and the field for each thing the Desk needs. For tasks that is what `records sync` takes today: the id, the title, when it is due, its page, its rank, its thread, and the rule for which records need the person. Its wire format is set in this plan's first commit, in the skill's reference and not in the specs.
2. **The check.** `install` and `status` read the sheet definitions with the kit's own reader and compare. Each kind gets one sentence: mapped and fits, not mapped, or what is missing.
3. **One reader.** A module of the skill turns the mapped sheets, read from the last commit and never from the working files, into what the Desk is told. `records sync` with no list given uses it, and so does the script.
4. **The script** is installed as `cycle.d/end`, beside the one that pushes the pads' branch. It keeps a mark of what the server last took, in the git directory, and sends what differs. With nothing to send it sends that nothing changed. It gives up after a few seconds and never fails the cycle.
5. **The server** keeps when each kind was last told, as `told_sheets` does for a sheet today, and puts it in the answers for the list, the drawer and the records of a thread. `DESK_MIRROR_STALE_MINUTES` takes the place of the fixed hour.
6. **The page** shows the time where it shows the mirror, and the plain words once it is too old. A kind that is not mapped says that it is not set up, in the place of rows.
7. **Tasks move over.** The skill's text no longer tells the bot to run `records sync` after each change to a task. It says when to run it by hand.

## Validation

- [ ] With tasks mapped, `status` says so. With a field named that the sheet does not have, `install` stops and `status` says which field, and nothing is told.
- [ ] A task the bot adds to its sheet and commits is on the Desk after the cycle ends, with no command run by the bot.
- [ ] A task changed in the working files and not committed is not told.
- [ ] A cycle in which nothing changed moves the time of the last telling and changes nothing else.
- [ ] `records sync` by hand and the script send the same for the same commit.
- [ ] With the Desk down the cycle ends as always, with one line in the loop's output. The next cycle sends what was missed.
- [ ] A telling that is cut off changes nothing in the mirror.
- [ ] The list of tasks shows when the Desk was last told. Past the set time it says plainly that it was not told since then, by the page's own clock and without a reload.
- [ ] A Done on a task is settled by the telling at the end of the cycle in which the bot closed it, as it is by a sync by hand today.
- [ ] A deployment that still runs `records sync` by hand, with no mapping, works as before, and `status` says that tasks are not mapped.
- [ ] On a server that is set apart all of this works, and the server has opened no file of the bot's repository.
- [ ] A telling pushes nothing and makes nothing unread.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **Which tasks need the person** is a judgment in some deployments and a field in others. The mapping takes a field or a simple rule over fields. A deployment whose rule is more than that keeps telling by hand, and `status` says so.
- **As committed.** The script reads the last commit, so a record the bot changed and has not committed is told a cycle late. The kit commits at the end of a cycle, and the script runs after that.
- **What changed.** The mark of the last telling is on the bot's side. When it is lost, the script sends everything, which the server takes as it takes a whole sync today.

## Notes

## Follow-ups
