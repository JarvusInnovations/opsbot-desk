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

In: the approval request card and its answers; the approval record in the structure store and the server's own decision log; `approval request`, `approval claim`, `approval check` and `approval used` in the kit skill; standing approvals and their page; expiry, single use and fingerprints; the item that tells the bot an approval was answered.

Out: changing any runtime's permission settings (a deployment's own step, documented here); the rest of the structure store (plan `structure`).

## Implements

- `specs/model.md`: Approval.
- `specs/architecture.md`: Approvals, under *Joining the bot's loop*; the approvals record in the structure store.
- `specs/principles.md`: 12.

## Approach

1. This slice opens the structure store: a sheet definition for approvals, written through gitsheets with one commit per decision, authored as the person. Plan `structure` reuses the same write path.
2. Separation first: the server runs as its own user, reached only through the private network's proxy, and a start-up check proves the bot's user cannot reach it as the person. Approvals stay off, with the reason shown, where that check fails. The kit skill's install sets this up and its status command reports it.
3. The server writes a decision only on a request carrying the person's identity. It refuses one from the bot's credential. It keeps a decision log in the conversation store's database and a claim compares the two.
3. The approval card is the first record card ([model](../specs/model.md), *Record card*): this slice builds the card mechanism for one kind, and plan `structure` extends it to the rest. The card follows the ask card in the design: actions as lines with their targets, the thing to be run or sent one tap away, approve all, approve some, no, and "always for this kind". A confirmation with undo comes before the write.
4. `approval claim` is the gate. It matches by request and action id, or by kind, target and fingerprint, against open single-use approvals first and standing ones second. It takes the approval in the same turn and prints the record's id, the claim's id and which kind of approval matched. `approval check` matches the same way and takes nothing.
5. `approval used` adds the outcome to a claim. Each claim is a record of its own, so an approval's record is not written again when it is used.
6. The skill's SKILL.md says how a deployment adopts it: the rule card names the Desk's record as the gate, and the runtime's settings get narrow rules for the kinds approved here, by the person's own change.

7. An experiment, reported and not assumed: whether the agent runtime's automatic safety review can be taught to honor an approval. It is built on the guarded form of the gate, never on the bot's own run of the command, because the bot controls its own environment. The guarded form is a hook or guard that runs outside the bot's control, as another user and from the app's own copy of the command. It takes the socket's path from a file root owns, and runs `approval claim --socket <path> --expect-owner <the Desk's user>`. Three variants, in this order:
   - A plain-language rule in the person's own settings that says an action is approved when that guard made the claim and got a yes, with the record's id and the card's wording cited before the gated command. The rule names the guard and the record, never a phrase, because any text the session reads can contain a phrase. A claim the session ran itself does not count.
   - A hook the person configures that runs the guard and attaches the server's own statement of the approval as application-provided context for the review, where the runtime has a documented field for that.
   - A settings-level pre-tool hook that runs the guard and answers allow on a yes.

   The guard claims once for each gated command, so the session does not claim the same approval first. Record what each test showed in the skill's adoption notes, and whether the runtime lets a hook run outside the bot's control at all. If it does not, the result is that the runtime cannot enforce approvals. The person makes every settings change.

## Validation

- [x] A request with three actions appears as a card in its thread. Approving two and declining one writes one record with three decisions, in one commit authored as the person.
- [x] `approval check` for an approved action exits 0 with the record's id. For the declined one, and for an action that was never on a card, it exits non-zero with the reason.
- [x] After `approval claim` said yes, the next claim and the next check exit non-zero, reported or not. Of two claims at the same time exactly one says yes.
- [x] The server takes the fingerprint of what a card shows. A request that names another one is refused, and one of something not shown has a name that the card prints.
- [x] An action without a fingerprint says so on the card, and a claim that names one for it exits non-zero.
- [x] Help among the arguments of an `approval` command never exits 0.
- [x] With `--expect-owner`, a socket of another user, or in a directory that others can write to, is refused.
- [x] A line break in a setting puts no line in the setup script: no script is printed.
- [x] A group, a directory or a page that opens a way in while the server runs turns approvals off at the next question.
- [x] An approval with a fingerprint stops matching when the fingerprint differs.
- [x] An approval past its end time does not match.
- [x] From the bot's user, a request to the server carrying the person's identity headers is refused or cannot connect, and with the separation missing the server starts with approvals off and says so.
- [x] A decision sent with the bot's credential is refused, and a record written straight into the repository does not make `approval check` say yes.
- [x] A message in the thread saying "yes, go ahead" creates no approval.
- [x] "Always for this kind" creates a standing approval that matches a later action of that kind and target, shows on the standing approvals page with its use count, and stops matching once ended there.
- [x] Answering a request reaches the bot's next check as an item addressed to its thread.
- [x] Undo within the confirmation writes nothing.
- [x] An end time more than 30 days away is refused, and one in another year shows the year.
- [x] A no voids every earlier unused yes to the same kind and target, by request and by kind. An unused yes can be withdrawn on its card, with undo, and a claim then says so.
- [x] After a backup is restored, what was used, withdrawn or refused since is still a no.
- [x] Groups that cannot be read, a lookup that hangs, and a setting that goes through a link keep approvals off.
- [ ] The runtime experiment in step 7 has been run and its result is written down, whichever way it came out.

## Risks / unknowns

- **Kinds need care.** A kind that is too wide turns one yes into many. The skill gives a naming rule and examples, and a standing approval always shows what it has matched.
- **The runtime's permission system** may still stop an approved command. Whether a runtime hook can consult `approval check` is not known yet and is not assumed here.
- **Fingerprints of things that change by themselves**, such as a build that picks up new commits, need a fingerprint of the inputs the person saw, stated on the card.

- **The command is not an enforcement point.** The bot can change its settings or its copy of the command. Until a guard outside its control makes the claim, approvals bind an honest bot only. The guarded form is built and tested, but no guard is.
- **What the host check cannot see**: rules in `sudoers`, a hooks directory that git is pointed at elsewhere, a remote of the records that is a path on the host, and a bot that can sign in to another device of the person's.
- **A use adds a file and a row, and the page of standing approvals lists every use.** An approval used many thousands of times would make that page long.

## Notes

- **Kinds and standing approvals were taken out later**, by plan [`approvals-without-kinds`](approvals-without-kinds.md). What is said of them here is how it was built first.
- **The plan is not done.** The runtime experiment (step 7) has not been run. Everything else is built and tested.
- **A socket alone was not enough.** A private network can take the bot's whole host for the person, and then the bot opens the Desk's own address and is let in. The server now tries that itself and keeps approvals off when it works, or when it cannot tell.
- **An independent security review** found nine things on the first version, and this plan has their fixes: what a fingerprint covers, the atomic claim, help that exited 0, the bot's door, the setup script, hidden characters, gaps in the host check, and text that spoiled a record.
- **A second review** found ten more, and this plan has their fixes: end times without a year or a limit, a yes that could not be taken back, a group check that failed open, links in configured paths, restored backups, the lookup of users, and hidden characters beside the actions.
- **A standing approval covers any version**, as the card says when it is given. A claim by kind may name a fingerprint, which is kept with the use and compared with nothing. A claim by request and action still has to match.
- **The records are in a repository of the server's own**, not in the bot's checkout, because using a repository the bot can write to could run the bot's programs as the server's user. They can be pushed to a branch of the bot's repository. The kit's recall and due do not read that branch by themselves, which is left for plan `structure`.
- **A claim of an action given "always"** goes to the standing approval. There is no single-use approval beside it.
- The boundary itself, a real second user refused by the socket, is tried in CI, where the test may become another user. Setting up a real host, with the printed script and a real network proxy, has not been tried.
