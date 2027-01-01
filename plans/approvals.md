---
status: in-progress
depends: [chat]
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Approvals

## Scope

The person approves the bot's gated actions in the Desk, in the thread where the work is, and the record of that answer is what the bot acts on.

In: the approval request card and its answers; the approval record in the structure store and the server's own decision log; `approval request`, `approval check` and `approval used` in the kit skill; standing approvals and their page; expiry, single use and fingerprints; the item that tells the bot an approval was answered.

Out: changing any runtime's permission settings (a deployment's own step, documented here); the rest of the structure store (plan `structure`).

## Implements

- `specs/model.md`: Approval.
- `specs/architecture.md`: Approvals, under *Joining the bot's loop*; the approvals record in the structure store.
- `specs/principles.md`: 12.

## Approach

1. This slice opens the structure store: a sheet definition for approvals, written through gitsheets with one commit per decision, authored as the person. Plan `structure` reuses the same write path.
2. Separation first: the server runs as its own user, reached only through the private network's proxy, and a start-up check proves the bot's user cannot reach it as the person. Approvals stay off, with the reason shown, where that check fails. The kit skill's install sets this up and its status command reports it.
3. The server writes a decision only on a request carrying the person's identity. It refuses one from the bot's credential. It keeps a decision log in the conversation store's database and `approval check` compares the two.
3. The approval card is the first record card ([model](../specs/model.md), *Record card*): this slice builds the card mechanism for one kind, and plan `structure` extends it to the rest. The card follows the ask card in the design: actions as lines with their targets, the thing to be run or sent one tap away, approve all, approve some, no, and "always for this kind". A confirmation with undo comes before the write.
4. `approval check` matches by request and action id, or by kind, target and fingerprint, against open single-use approvals first and standing ones second. It prints the record's id and which kind of approval matched.
5. `approval used` closes a single-use approval and adds a use to a standing one, with the outcome.
6. The skill's SKILL.md says how a deployment adopts it: the rule card names the Desk's record as the gate, and the runtime's settings get narrow rules for the kinds approved here, by the person's own change.

7. An experiment, reported and not assumed: with `approval check` working, test whether the agent runtime's automatic safety review can be taught to honor it, first by a plain-language rule in the person's own settings that says an action is approved when the session ran the check for it and got a yes with a record id, paired with an instruction to the session to run the check and cite the record id and the card's wording before the gated command; then with a hook the person configures that fires after the check and attaches the server's own statement of the approval as application-provided context for the review, where the runtime has a documented field for that; then by a settings-level pre-tool hook that runs the check and answers allow. The rule names the command and the record, never a phrase, because any text the session reads can contain a phrase. Record what each test showed in the skill's adoption notes. The person makes every settings change.

## Validation

- [x] A request with three actions appears as a card in its thread. Approving two and declining one writes one record with three decisions, in one commit authored as the person.
- [x] `approval check` for an approved action exits 0 with the record's id. For the declined one, and for an action that was never on a card, it exits non-zero with the reason.
- [x] After `approval used`, the same check exits non-zero: the approval is spent.
- [x] An approval with a fingerprint stops matching when the fingerprint differs.
- [x] An approval past its end time does not match.
- [x] From the bot's user, a request to the server carrying the person's identity headers is refused or cannot connect, and with the separation missing the server starts with approvals off and says so.
- [x] A decision sent with the bot's credential is refused, and a record written straight into the repository does not make `approval check` say yes.
- [x] A message in the thread saying "yes, go ahead" creates no approval.
- [x] "Always for this kind" creates a standing approval that matches a later action of that kind and target, shows on the standing approvals page with its use count, and stops matching once ended there.
- [x] Answering a request reaches the bot's next check as an item addressed to its thread.
- [x] Undo within the confirmation writes nothing.
- [ ] The runtime experiment in step 7 has been run and its result is written down, whichever way it came out.

## Risks / unknowns

- **Kinds need care.** A kind that is too wide turns one yes into many. The skill gives a naming rule and examples, and a standing approval always shows what it has matched.
- **The runtime's permission system** may still stop an approved command. Whether a runtime hook can consult `approval check` is not known yet and is not assumed here.
- **Fingerprints of things that change by themselves**, such as a build that picks up new commits, need a fingerprint of the inputs the person saw, stated on the card.

## Notes

- **The plan is not done.** The runtime experiment (step 7) has not been run. Everything else is built and tested.
- **A socket alone was not enough.** A private network can take the bot's whole host for the person, and then the bot opens the Desk's own address and is let in. The server now tries that itself and keeps approvals off when it works, or when it cannot tell.
- **The records are in a repository of the server's own**, not in the bot's checkout, because using a repository the bot can write to could run the bot's programs as the server's user. They can be pushed to a branch of the bot's repository. The kit's recall and due do not read that branch by themselves, which is left for plan `structure`.
- **A use of an action given "always"** goes to the standing approval. There is no single-use approval beside it.
- The boundary itself, a real second user refused by the socket, is tried in CI, where the test may become another user. Setting up a real host, with the printed script and a real network proxy, has not been tried.
