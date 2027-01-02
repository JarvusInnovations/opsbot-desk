---
status: planned
depends: [contracts]
specs:
  - specs/architecture.md
  - specs/model.md
  - specs/contracts.md
  - specs/pads.md
---

# Plan: The mirror of the tasks and pads in the checkout go

## Scope

In the release after the one that brings [`contracts`](contracts.md): the Desk no longer takes a telling of a sheet. A deployment maps its tasks, or has no list of them. And pads are in the server's clone only.

In: taking out `records sync`, `record closed`, `record changed`, `record link`, `record unlink`, the routes behind them, the Done and its note as items of the heartbeat script, the mirror's table, and what the page says of a row that was sent and of how old a telling is.

In as well: `DESK_PADS_REPO` and all that is there for it, which is `server/src/pads-checkout.ts` but for the look at the branch, its part of `server/src/pads.ts` and of the settings, `in_checkout` in the state of pads, `pads-push.mjs` and `cycle.d/end/90-desk-pads` of the skill, `settings.pads`, and the second run of the tests of pads (`test:pads-in-checkout`).

Out: `records list`, cards that are a record's face, and the link of a record to a thread where its sheet has no field for one. They stay.

## Implements

- `specs/architecture.md`: Records of the bot's own, without what is there for one more release.
- `specs/model.md`: Records without a card, A note on a Done and A record and its thread, the same.
- `specs/contracts.md`: Task.
- `specs/pads.md`: Where pads are kept, without *Pads in the bot's own checkout*.

## Approach

1. Take out what each of these says that it goes: the replies with `deprecated` are the list.
2. A card of a record whose sheet is not mapped keeps the title it was posted with, and its answer is an item as now. How the bot ends such a card when the record closes elsewhere is `step withdraw`.
3. `status` names a deployment that still has a list it told of and no mapping.
4. The look at the checkout before the first use of the clone stays for this release as well, for a Desk that skipped one: a pad that is only there would else be gone from sight. Without a remote, pads are off and the page says what to set.

## Validation

- [ ] No route, command, table or sentence of the page is left that is there only for a sheet that is told of.
- [ ] A deployment without a mapping has no list of tasks, and the page says that it is not set up.
- [ ] A store with a mirror from before opens in place.
- [ ] A Desk with `DESK_PADS_REPO` and no remote says on the page and in `status` that pads are off and what to set, and its bot's checkout is not written to.
- [ ] One that names a remote only now gets its pads once the remote has them all.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- A deployment that skipped a release finds its list gone. The release note and `status` have to say what to do.

## Notes

## Follow-ups
