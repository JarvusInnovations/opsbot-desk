---
status: accepted
date: 2027-01-02
supersedes: []
superseded_by:
governs:
  - specs/contracts.md
  - specs/architecture.md
  - specs/model.md
  - specs/principles.md
---

# 0002: The Desk reads and writes the bot's records, through contracts

This record builds on [0001](0001-two-stores.md) and supersedes nothing. The protocol has no form for a record that refines another, so this is an ordinary record that names the one it stands on.

## Question

Who keeps projects, streams and the daily list, and who writes them when the person changes one on the Desk? And how does the Desk know what is in the bot's records at all?

## Constraints

- What 0001 calls an effort is a project here: a piece of work with a done-when.
- 0001 chose the bot's repository as the home of structure, written by the Desk's server and by the bot alike. Nothing was built that way for projects, streams and the daily list. Tasks were built another way: the bot tells the Desk, the Desk keeps a mirror, and a Done by the person waits as an item for the bot.
- The Desk keeps only what serves its own workflows and state. Content that matters outside the Desk belongs in the bot's repository (principle 14).
- The person already waits a long time for things to happen. Each thing that is queued for a turn of the bot adds to that.
- A record the kit cannot see does not exist for the bot.
- An approval counts as proof only while the bot cannot write it.
- Day notes are on a branch of their own in the bot's repository, written by the server. That was judged to make sense as long as it is the bot's repository.

## Options

### A: The bot owns the records and tells the Desk

The records are sheets of the bot's own. The bot's side tells the Desk of them, by a command or by a script at the end of a cycle, and the Desk keeps a mirror. A change the person makes on the Desk becomes an item for the bot, and the bot writes the record.

- **Buys:** One writer for each record. It is how tasks work today. The server never opens the bot's repository, so it also works where the server cannot reach it.
- **Costs:** Every change by the person waits for a turn of the bot, and the page has to show it as pending until then. The Desk's copy is a mirror that can be behind, so the page has to say how old it is. A bot that is down leaves the person's changes waiting.

### B: The server reads and writes the bot's records

The choice of 0001. The server reads the records from the bot's repository as they are committed, and writes them through gitsheets, one commit for each act, with the person as the author. The bot writes the same records with its own tools, and sees what the person changed at its next cycle.

- **Buys:** Nothing the person does waits for the bot's turn. There is no mirror that can go stale, because the page shows the record itself. The shapes of the records are the contract between the two, and they can be written down and checked. The person is the author of their own commits.
- **Costs:** Two writers of the same records, so there has to be a rule for when both change one close together. The Desk has to reach the bot's repository, so a Desk that cannot is out of scope. The Desk has to know the shape of each record, which a deployment must map its own sheets to.

### C: The server keeps them on a branch of its own

As pads are kept: a branch in the bot's repository that only the server commits to.

- **Buys:** One writer, and a write at once. The bot's own history stays as it is.
- **Costs:** The records are not among the bot's checked-out files, so the kit's recall and due do not see them, and the bot could not write them with its own tools. Projects, streams and the day's list are records the bot works with all the time.

## Choice

B, which is what 0001 chose. A draft of this record chose A, and the owner turned it around on 2027-01-02, for three reasons. Nothing the person does should wait for the bot's turn: the Desk writes the record, and the bot sees the change at its next cycle. There should be no mirror: the Desk reads the records through their shapes. And the choice follows from principle 14: what matters outside the Desk is in the bot's repository, and the Desk works on it there.

- A lost because it queues every change of the person's behind a turn of the bot, and because its mirror is one more thing that can be wrong.
- C lost for the records the bot works with itself. It stays the right form for day notes, which the bot does not work with unless it is asked.

What this record adds to 0001:

- **A set of contracts.** The Desk ships the shapes of the records it works on, from our own practice, and they are opinionated. A deployment maps its sheets to them. An adopting bot reads the contracts and adds or converts what its own records lack. So adopting the Desk brings a way of keeping tasks, projects, streams and notes with it.
- **A rule for attention.** The person's work on the Desk does not wait for the bot and does not by itself take the bot's attention (principle 15). Day notes are the plain case: the bot may read and write them, and working on them goes through no turn of the bot.
- **A feed of changes.** The bot learns what the person changed from one item for each change, at its next cycle.
- **A rule for two writers.** Where both changed one record close together, the person's write stands and the bot is shown the difference.
- **One exception.** The proof of an approval stays in a store of the Desk's own, because it only counts if the bot cannot write it.

## Revisit if

- Two writers lose or garble records in daily use, in spite of the rule.
- A Desk is wanted where the server cannot reach the bot's repository at all.
- The contracts turn out too narrow for deployments that keep their records another way, so that adopting the Desk means rebuilding more than it gives.
- The bot misses changes of the person's that it should have acted on at once, because they do not wake it.
