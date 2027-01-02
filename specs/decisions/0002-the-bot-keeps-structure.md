---
status: proposed
date: 2027-01-01
supersedes: [0001-two-stores]
superseded_by:
governs:
  - specs/architecture.md
  - specs/model.md
---

# 0002: The bot keeps efforts, streams and the daily list, and tells the Desk

## Question

Who keeps efforts, streams and the daily list, and who writes them when the person changes one on the Desk?

## Constraints

- A record the kit cannot see does not exist for the bot. This is as in [0001](0001-two-stores.md).
- The person must be able to read, review and take away their own structure without the app running. This is as in 0001 too.
- The Desk keeps only what serves its own workflows and state, and content that matters outside the Desk is the bot's, reached through a declared contract (principle 14 in [principles.md](../principles.md)). The choice below follows from this.
- No part of the Desk is used without a bot (principle 13). A part may count on the bot to fill it and keep it current.
- A server that is set apart from the bot must stay out of a repository the bot can write to. Approvals that count as proof need such a server.
- The bot's tasks are already kept this way. The bot tells the Desk which of them need the person, the Desk keeps a mirror, and a Done by the person reaches the bot as an item. That has been in daily use.
- Nothing has been built the way 0001 chose for these three kinds of record.

## What changed since 0001

0001 chose one home for all structure: gitsheets records in the bot's repository, "written through the Desk's server and by the bot alike". Since then each kind of structure that was built went somewhere else, each for a reason of its own. Approvals went to a repository of the server's own. Pads went to a branch of their own that only the server writes. The bot's tasks stayed the bot's, and the Desk mirrors them. Efforts, streams and the daily list were the last kinds still planned as 0001 chose, and the plans that would build them had not started.

The rest of 0001 is carried over and is not reopened here: conversation in one SQLite file with attachments beside it, for the reasons 0001 gives against its options A and B.

## Options

### A: The bot owns the records and tells the Desk

The three kinds are sheets of the bot's own, in its repository. The deployment declares which sheet holds each kind and which fields carry what the Desk needs. A script that runs at the end of every cycle reads those sheets as committed and sends the Desk what changed, so the telling does not depend on the bot remembering a command. The server never opens the repository: it is pushed to, and does not pull. A change the person makes on the Desk becomes an item for the bot, and the bot writes the record.

- **Buys:** One writer for each record. It is the way tasks already work, so it is the only one of the three options that has been proven in use. It follows principle 13. It works when the server is set apart, because the server never opens the bot's repository. The records sit with every other record of the bot, where the kit's recall, due and sync see them. A deployment that already keeps work records has nothing to import.
- **Costs:** A change by the person takes effect only at the bot's next cycle. The page has to show that honestly, as pending until the bot confirms. The Desk's copy is a mirror, so it can be behind: it is as fresh as the last cycle that ended, and the page has to say when it was last told. A bot that is down leaves the mirror as it was and the person's changes waiting. The deployment has one more thing to set up, which is the mapping of its sheets.

### B: The server writes into the bot's repository

The choice of 0001. The server writes the records through gitsheets, one commit for each change, with the person as the author. The bot writes the same records with its own tools.

- **Buys:** A change by the person is written at once, with no cycle to wait for. The person is the author of their own commits.
- **Costs:** Two writers of the same records, so every write carries the version it was based on and a conflict has to be shown. A server that is set apart cannot do it at all. The Desk has to know the shape of each deployment's sheets. Nothing has been built this way, so its cost in use is not known.

### C: The server keeps them on a branch of its own

As pads are kept: a branch in the bot's repository that only the server commits to, and that the bot reads through the Desk's commands.

- **Buys:** One writer, and a write at once. The bot's own history stays as it is.
- **Costs:** The records are not among the bot's checked-out files, so the kit's recall and due do not see them, and a record the kit cannot see does not exist for the bot. The bot would have to ask the Desk for its own work at every cold start. A server that is set apart does not offer it today, as it does not offer pads.

## Choice

A. The owner chose it among these three, written out, on 2027-01-01. It is how tasks work today, it follows principle 13, and it works when the server is set apart. Its cost is one cycle of latency, which we accept as long as the page shows it honestly.

The telling is pushed by the bot's side and not pulled by the server, because a server that is set apart from the bot's repository must stay out of it. A server that read the sheets itself, even through a declared contract, would be option B's reach into that repository again. The contract is declared all the same, so that a script can do the telling and the bot does not have to remember it.

- B lost because it does not work when the server is set apart, and it has not been built or used anywhere.
- C lost because it does not work when the server is set apart today either, and it has not been used for records the bot must act on.

## Revisit if

- The wait for the bot's next cycle makes the page feel broken in daily use, even with the pending state shown.
- The mirror is often behind or wrong because the bot does not tell.
- The kit gains a way for another writer to change the bot's records safely, with the server set apart.
- The Desk is to be used while the bot is down for long stretches, which principle 13 rules out today.
