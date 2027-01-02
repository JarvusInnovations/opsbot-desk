---
status: superseded
date: 2026-12-31
supersedes: []
superseded_by: 0002-the-bot-keeps-structure
governs:
  - specs/architecture.md
  - specs/model.md
---

# 0001: Where the Desk keeps its data

## Question

The Desk holds two kinds of data. Structure: streams, efforts, plans, the daily list, asks and their answers. Conversation: messages, read marks, live steps, attachments. Where does each live?

## Constraints

- The bot already keeps its records as gitsheets in its own repository. The kit recalls them at every cold start, lists what is due, and syncs them at the end of every cycle. A record the kit cannot see does not exist for the bot.
- The person must be able to read, review and take away their own structure without the app running.
- A chat produces many small writes: every message, every live step, every read mark. A commit for each would bury the repository's history and make every sync slower.
- The Desk must run for a deployment that has nothing but the kit: no extra database server, no hosted service.
- Attachments can be large and are often private.

## Options

### A: Everything in gitsheets

One store. Messages are records too.

Simple to explain, and everything is reviewable in git. But message volume lands in the repository's history, live steps and read marks have no sensible commit, and attachments do not belong in git. The bot's own sync would slow with every conversation.

### B: Everything in a database beside the repository

One store, fast, and the usual shape for a chat app.

The bot's structure would leave its repository. The kit's recall, due and sync would need a second path into the database, and the person could no longer read or review their efforts as files. It also moves the record of work away from where every other record of the bot lives.

### C: Structure in gitsheets, conversation in one SQLite file

Two stores, split by kind. Structure is gitsheets records in the bot's own repository, written through the Desk's server and by the bot alike. Conversation is one SQLite file beside the server, with attachments as files next to it.

Each kind of data sits where its write pattern fits. The cost is a boundary: a thread in SQLite and its effort record in git must name each other, and a promotion writes to both.

On trusting SQLite with it: the known ways to lose data are a database on a network drive, copying the file while it is written, and switching its safety settings off. One writer, a local disk, write-ahead logging with full sync, a nightly integrity check and backups through its own backup call rule those out. A database server would be sturdier in none of these ways that matter here, and would cost every deployment a service to run.

## Choice

C. Structure in gitsheets records in the bot's repository; conversation in one SQLite file with attachments beside it.

The boundary is kept narrow by one rule: the conversation store never holds a fact the bot must act on. When a thread gains structure, the structure is written to a record, and the thread keeps only the record's id. When a decision is made in a thread, the bot writes it to the record, as it does today for a chat thread anywhere else.

## Revisit if

- People want to search or review whole conversations in git, not only the structure taken from them.
- gitsheets gains an append log cheap enough for message volume.
- A deployment needs the Desk on more than one host, where one SQLite file stops being enough.
