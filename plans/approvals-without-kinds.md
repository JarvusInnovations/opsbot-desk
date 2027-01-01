---
status: in-progress
depends: [approvals, approvals-plain-mode, answer-stages]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Approvals without kinds

## Scope

An action had a kind and a target besides its line, and the person could approve a kind for always. That was a second set of rules beside the person's own. Take kinds and standing approvals out. What needs an approval is the bot's judgment under the person's rules, and a yes is for one action, once.

In: the request, the card, the claim, the records, the command, the page of standing approvals, and what becomes of those that were given.

Out: any other rule by which one answer changes another.

## Implements

- `specs/model.md`: Approval.
- `specs/architecture.md`: Approvals.

## Approach

1. Request: an action is its line, what it changes, and what is shown or a fingerprint. `kind` and `target` are taken and ignored for one release, with a note in the response.
2. Claim: by request and action only. The command says that kinds were removed when it gets `--kind` or `--target`.
3. Each request stands alone: a no takes nothing back on another card.
4. Data: a migration adds the end of each standing approval to the log, and a withdrawal for each action that was approved that way, so nothing that reads an approval has to know of them. The server writes the same records to the repository when it opens it. Nothing is deleted or changed.
5. Page: it listed only standing approvals, so it goes. Why approvals are off was there too, and is now one tap away at the foot of the chat list and on a card.
6. Characters that can pass for others were pointed out in the target. Now they are looked for in every text of the card, in addresses and in words that mix alphabets, because plain prose has quotation marks and names.

## Validation

- [ ] A request without kinds goes from the request to the report in both modes, and no new record has a kind or a target.
- [ ] One that still sends them is accepted, with a note, and keeps neither.
- [ ] A claim by kind is refused by the server, and by the command with a message that says why.
- [ ] A no on one card leaves a yes on another as it was.
- [ ] The migration ends every standing approval in the log and the repository with the reason, and keeps every row. A use claimed before it can still be reported.
- [ ] The card has no control for always, and the list of open cards has nothing of standing approvals.
- [ ] Light and dark, 390 and 1440 were looked at.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **The line is all there is.** A bot that leaves out where a thing goes gets a card that does not say it. The skill tells it to put that in the line.
- **A guard has only the fingerprint** to tie a yes to what it does, since there is no kind or target to claim by. It has to be of the whole command.

## Follow-ups

- In the release after this one, take `kind` and `target` out of the request's schema, with the note, and the sentence about them out of `specs/model.md`.
