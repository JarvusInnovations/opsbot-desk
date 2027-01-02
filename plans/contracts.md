---
status: done
depends: [records-in-the-list, record-thread-link, done-note, pad-records]
specs:
  - specs/contracts.md
  - specs/architecture.md
  - specs/model.md
  - specs/principles.md
  - specs/pads.md
pr: 63
---

# Plan: Contracts

## Scope

The Desk reads and writes the bot's records through declared contracts. The task list is the first to move: the Desk reads the tasks themselves, and a Done is written to the record at once.

In: the mapping of a deployment's sheets to the contracts, and its check at `install` and in `status`; the server's own clone of the bot's repository, with its pulls and pushes; the reader; the writer, with one commit for each act and the person as its author; the rule for two writers; the change feed in the heartbeat script; the task contract, built whole; the sheet definitions the skill brings for every contract; the adoption text in the skill; pads moved onto the clone.

Out: the daily list, streams and projects on the page, which are plans [`day-order`](day-order.md), [`streams`](streams.md) and [`projects`](projects.md). This plan gives them the mapping, the reader, the writer and the feed, and ships their sheet definitions. The items for answers on cards, which stay as they are. The proof of an approval, which stays in the server's own repository.

## Implements

- `specs/contracts.md`: What a contract is; Adopting the Desk; How the two work on one record; Task; the mapping of Day note and Event pad.
- `specs/architecture.md`: The bot's records; The change feed; the rows for the mapping, the heartbeat script and the cycle end; what changes in Records of the bot's own and in Stores.
- `specs/model.md`: The bot's records; what changes in Records without a card, A note on a Done and A record and its thread.
- `specs/principles.md`: 14 and 15.

## Approach

Decisions: [0001 two stores](../specs/decisions/0001-two-stores.md) and [0002 records through contracts](../specs/decisions/0002-the-bot-keeps-structure.md).

1. **The mapping** is a part of the deployment's settings in the bot's repository: for each contract the sheet, and for each field of the contract the field of the sheet. Its wire format is set in this plan's first commit, in the skill's reference.
2. **The check.** One module compares a mapping with a contract and the sheet's own definition. `install`, `status` and the server use it, so all three say the same.
3. **The clone.** The server clones the bot's remote into its data directory, with hooks off and no setting taken from what it pulls. A setting names the remote. It pulls at the cycle end script's word, before each write and on a timer.
4. **The reader** is one module over gitsheets and the clone: the records of a contract, in the contract's own field names, for the commit that is checked out. The list of what needs the person is composed from it in the place where it is composed from the mirror today.
5. **The writer** is one module: it takes a contract, a record, the fields to set and the person, and makes one commit and a push. It writes only fields the contract lets the Desk write.
6. **Two writers.** A refused push is pulled and the commit put on top. Where the same record changed on both sides, the person's fields are written again over the bot's, and a row for the bot's item is kept with both versions. The skill's sync does the same from the bot's side, and the plan checks what the kit's own sync does first.
7. **The feed.** The server keeps a row for each write it made for the person. The heartbeat script asks for those since its watermark and prints one item for each. It adds nothing to the wake file.
8. **Tasks.** Done on a row writes `state` and `done_note`, held for the time to undo as now. Starting a chat from a task writes its `thread`. The mirror tables, `records sync`, `record closed`, `record changed`, `record link` and the Done as an item are taken out, in the release after the one that brings this, so that a deployment has one release to map its sheet.
9. **A step that is a task's face** keeps its answers as items. The bot closes the task after it has looked, as now.
10. **Pads** move onto the clone: the server commits to their branch there and pushes it. The script that pushed the branch from the bot's side goes.
11. **The skill** gets the contracts as a reference the adopting bot reads, a sheet definition for each, and the steps to map or convert what a deployment has.

## Validation

- [x] With the tasks mapped, `status` says that the task contract fits. With a field missing, `install` stops and `status` says which, and the task list says that it is not set up.
- [x] A task the bot adds, commits and pushes is on the Desk when its cycle ends, with no command run for it and no mirror table written.
- [x] Done on a task is one commit in the bot's repository, with the person as its author and the note in it. The row is gone at once, and the bot's checkout has the commit after its next sync.
- [x] The Desk's commit changes no field that the contract does not let it write: a task with ten other fields has them as before.
- [x] The bot gets one item for that Done at its next check, with what changed from and to. The wake file got no line for it.
- [x] When the bot and the person change the same task within one cycle, the task stands as the person left it, and the bot gets an item with both versions.
- [x] When they change two different tasks within one cycle, both changes stand and there is no such item.
- [x] A push that fails is tried again, the act stays done on the page, and the health answer says that a push is waiting.
- [x] The server has opened no file of the bot's working checkout, and the clone runs no hook and takes no setting from what it pulled.
- [x] A chat started from a task writes the task's `thread`, and the row then leads to the chat.
- [x] A step that is a task's face is answered as before, and its item is as before.
- [x] A save of a pad is a commit on the pads' branch in the clone and is pushed by the server. Saving a pad gives the bot no item.
- [x] A deployment that has not mapped its tasks still has its mirrored list for one release, and `status` says what to do.
- [x] The skill holds a sheet definition for each of the six contracts, and each passes the check against its contract.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The kit's sync.** The person's write reaches the bot only if its sync pulls, and the rule for two writers needs it to keep the person's side on a conflict. What the kit does today has to be read first. If it cannot, the rule is kept on the server's side alone, and the plan says so in its notes.
- **A server that is set apart.** As built it stays out of the bot's repository, for fear of settings that run programs. A clone of its own with hooks off is meant to lift that. It needs a remote the server's user can push to, and a check that nothing pulled can run. Until that is shown, such a server has the chat and approvals only.
- **Which tasks need the person.** The mirror let the bot choose by any rule. The contract takes a field or a simple rule over fields. A deployment whose rule is more than that has to write the answer into a field.
- **Pushing for the person.** The server needs a credential that can push to the bot's remote. It is one more secret of the server's.
- **Reading at each request.** A sheet with thousands of records is read for each commit once, and kept in memory for that commit.

## Notes

**What it became.**

- `server/src/records/`: `contracts.ts` (the contracts and the one check), `git.ts` (the one way git is run), `clone.ts`, `reader.ts`, `writer.ts`, and `bot-records.ts`, which follows the remote and holds the rule for two writers. `server/src/store/acts.ts` is what the person did: a row before it is a commit, until the remote has it, and then the change feed.
- Routes: `GET /api/bot/records/changes`, `POST /api/bot/records/pull`, `POST /api/bot/contracts/check`. The routes of the person are as before, and write at once where the sheet is mapped.
- Settings: `DESK_RECORDS_REMOTE`, `DESK_RECORDS_TOKEN_FILE`, `DESK_RECORDS_BRANCH`. `DESK_PADS_REPO` works for one more release where no remote is named.
- The skill: `references/contracts.md`, `templates/sheets/`, and the command `contracts`. The script that pushes pads is installed only where they are still in the checkout.

**How an act lands.** The clone's branch is always the remote's tip with the acts that are not there yet on top, each written anew when the tip moves. So a push that is refused is pulled and tried again without a merge, and the person's fields are written over whatever the bot wrote. An act is known to have landed by its `Desk-Act` trailer, because the bot's sync can write the commit anew.

**What the kit must do that this repository cannot.** Read at the kit's `repo_sync` of December 2026:

- **The deployment has to set `"repo_sync": "sync"`**, with the folder of each mapped sheet under `repo_sync_paths`. With `pull` the kit never pushes, and with a folder that is not named it does not rebase, so a commit of the person's and one of the bot's stop each other until someone rebases by hand.
- **On a conflict in a contracted record the kit has to keep the person's side.** Today it gives up the rebase and makes one item for a person. Nothing is lost then, but the bot's push waits. What to do is plain from the commit: one with a `Desk-Act` trailer is the person's, `Desk-Record` names the record, and the fields it changed stand while the bot's other fields are applied again.
- **It would help to run the cycle end scripts after its push**, or one more then. It runs them before, so the server looks again after 5, 20 and 60 seconds, and when the waker sees the lock go.

The Desk's side is safe without any of it: the server resolves every conflict that it meets in its own push.

**Not as the plan had it.**

- The mapping is read from the repository's `opsbot.json` as it is committed, so the bot changes it and no setting of the server's does.
- The remote is `https` only. With a path, git would run that repository's hooks as the server's user.
- **Records that gitsheets would change in passing are not written.** Its round trip makes a local day or time of TOML an instant and `1.0` a `1`. The writer compares first, refuses with the command that puts it right, and changes nothing.
- **A definition with code in it does not fit**: expressions in a path, a sort rule in code, `checks`, `implements`, a rollup.
- `done_on` is in the task contract, because many a sheet asks for the day once a task is done.
- **Pads have a release of transition, as tasks have.** A Desk with `DESK_PADS_REPO` and no remote keeps them in the bot's checkout as before (`server/src/pads-checkout.ts`). Without that, an update would have waited for a token. The tests of pads run both ways, and `test:pads-in-checkout` is the second one. At the switch the server first looks whether the remote has all that the checkout has.
- **That pads are off is said on the page.** Before, they were only not there.
- A stop or a limit of time ends git with all it started. Ending git alone left its helper for the network, and the server waited for that one without end.

**With what came to `develop` meanwhile.**

- A Done on the front page is the same write. It is held on the page for the 6 seconds of Undo, as it was before, so an Undo leaves no commit and no act, and leaving the page is an Undo. There is no second commit that takes one back.
- Lines the bot adds to a pad and the marks of what was sent are commits in the clone too, and are pushed by the server. Lines that wait are added once the clone can be read.

**Not tested.** A real push to GitHub with a fine-grained token, and the loop of a real deployment with the kit's sync on the other side. The tests have git's own HTTP server and plain git in the bot's checkout.

## Follow-ups

- Deferred to [`mirror-removal`](mirror-removal.md): taking out the mirror, its commands and the Done as an item, in the next release.
- Deferred to plans [`day-order`](day-order.md), [`streams`](streams.md) and [`projects`](projects.md): the other contracts on the page.
- What the kit must do, above, is for the opsbots repository. No issue was opened there.
- gitsheets: a write that keeps local days and times and the form of numbers. No issue was opened there.
