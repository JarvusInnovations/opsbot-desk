# Contracts

> The day note and the event pad are built. The task is built another way, with a mirror, and plan [`contracts`](../plans/contracts.md) moves it here. The effort, the stream and the daily list are planned. Each field below says which it is.

The records the Desk works on, and what the Desk and the bot may count on in each. Principles are in [principles.md](principles.md), what the person sees of each record is in [model.md](model.md), and how the server reads and writes them is in [architecture.md](architecture.md#the-bots-records). Why it is done this way: [0001](decisions/0001-two-stores.md) and [0002](decisions/0002-the-bot-keeps-structure.md).

## What a contract is

The Desk ships a set of record contracts. They come from our own practice of working with an ops bot, and they are opinionated: they say how tasks, efforts, streams, a day's order and a day's notes are kept to get the most out of the Desk.

- **The records are the bot's.** Each is a gitsheets record in the bot's repository (principle 14). The Desk keeps no copy.
- **A contract says five things**: what the record is for, the fields and states the Desk relies on, what the Desk writes and when, what the bot is expected to do with a change, and what is left to the deployment.
- **A deployment maps each contract to a sheet of its own**, in its settings: which sheet, and which of its fields is which field of the contract.
- **Fields beyond the contract are the deployment's.** The Desk does not show them, and a write of the Desk's leaves them as they are.
- **`status` checks the mapping against the contract.** For each contract it says in one sentence that it fits, that it is not mapped, or what is missing. `install` does the same check.
- **A contract that is not mapped turns off its part of the Desk**, which says that it is not set up. The rest works.
- Wire formats, the names of settings and the layout of a sheet's folders are not in this spec. The plans and the skill's reference have them.

## Adopting the Desk

**An adopting bot reads these contracts** and compares them with its own records.

- Where it keeps such records already, it maps them, and adds the fields that are missing.
- Where it keeps them in another shape, it converts them, or keeps its own and maps what fits.
- Where it has none, it takes the sheet definition the skill brings for that contract as it is.
- The Desk imports nothing and converts nothing. The bot does it, in its own repository, with `status` to say when the mapping fits.

So adopting the Desk brings an opinionated way of doing the core of keeping track of work and notes with it. A deployment that wants only the chat maps nothing.

## How the two work on one record

[architecture.md](architecture.md#the-bots-records) says how. In short:

- **The Desk reads a record as it is committed.** There is no mirror.
- **The Desk writes at once**, one commit for each act of the person's, with the person as its author. Nothing waits for a turn of the bot (principle 15).
- **The bot writes the same records with its own tools.**
- **Where both changed one record close together, the person's write stands**, and the bot is shown the difference.
- **The bot learns of the person's changes at its next cycle**, one item for each, except where a contract says that a change gives none.

## Task

A thing the person must do or decide, which the bot keeps track of.

| Field | What it is | |
| --- | --- | --- |
| `id` | Names the record in its sheet | Built |
| `title` | One line | Built |
| `due` | The day or the time it is due, if any | Built |
| `page` | A web address where it can be read, if any | Built |
| `rank` | A number for the bot's order among tasks, lower first, if any | Built |
| `thread` | The chat it came from or is talked about in, and the message there, if any | Built |
| Whether it needs the person now | Today the bot says so by what it tells the Desk. Planned: a field, or a simple rule over fields, named in the mapping | Planned |
| `state` | `open` or `done` | Planned. Today the bot alone closes a task |
| `done_note` | The person's words with a Done, if any | Planned. Today the note reaches the bot as an item |

- **The Desk writes**: a Done, which sets the state with the note, and the thread when a chat is started from the task. Both are planned. Today a Done is an item for the bot, and the bot writes both.
- **The bot is expected to** do what follows from a Done in its own records: the next date of a task that repeats, what waited on it. Where it finds the task not done, it opens it again and says why in the chat.
- **A [card that is a task's face](model.md#a-card-that-is-a-records-face)** is answered as before, and that answer goes to the bot as an item.
- **Left to the deployment**: every other field, how a task repeats, where tasks come from, and which of them are the person's.

## Effort

A chat with a done-when. [model.md](model.md#effort) says what the person sees. All of it is planned.

| Field | What it is |
| --- | --- |
| `chat` | The thread it belongs to. One open effort for a chat |
| `done_when` | One checkable sentence |
| `state` | `open`, `done` or `dropped` |
| `evidence` | What settled it and where to see it. Required once it is `done` |
| `reason` | Why it was dropped, once it is |

- **The Desk writes**: a new record when the person sets a done-when; `dropped` when they take it away; `done` with the evidence when they archive the chat from the card that says all is done.
- **The bot is expected to** write an effort itself when the two agree on one in the chat, to give the evidence on the card that says all is done, and never to set `done` without evidence.
- **Left to the deployment**: steps, plans and anything else it keeps on a piece of work.

## Stream

A standing lane of the person's attention. [model.md](model.md#stream) says what the person sees. All of it is planned.

| Field | What it is |
| --- | --- |
| `name` | What it is called |
| `chats` | The threads in it. A chat is in one stream at most |
| `summary` | One line on how it stands, if any, with when it was last kept |

- **The Desk writes**: a chat filed or unfiled, and a new stream the person asked for.
- **The bot is expected to** file chats by itself where it is plain, and to keep the summary line of a stream it touched current.
- **Left to the deployment**: which streams there are, and anything else on them.

## Daily list

The bot's order for one day's [path](model.md#the-path). [model.md](model.md#the-daily-list) says what the person sees. All of it is planned.

| Field | What it is |
| --- | --- |
| `date` | The day |
| `items` | What is on it, in order. Each names a card or a task and copies neither, and can have one line of why |
| `released_at` | When it was released. Without it the list is a draft, and the Desk does not use it |
| `put_down` | What the person put down for today, and when |

- **The Desk writes**: an entry in `put_down`, for a Not now. Nothing else.
- **The bot is expected to** compose the list and release it at the time the person set. A put-down asks nothing of it.
- **Left to the deployment**: how a day is composed, and the release time.

## Day note

The person's [pad](pads.md) for one day. Built.

| Field | What it is |
| --- | --- |
| `date` | Its day |
| `lines` | How many lines have text |
| `open_todos` | How many of them are open todos |
| The body | The outline, as [pads.md](pads.md#where-pads-are-kept) says |

- **It is on a branch of its own** in the bot's repository, which only the server commits to. That is the bot's repository, so it is where principle 14 wants it.
- **The Desk writes** every save, and the lines the bot adds through the server.
- **A change gives the bot no item** (principle 15). The bot is free to read a day note, and reads it when the person asks or in a routine that says so. A line the person [sends to the bot](pads.md#send-to-the-bot) is a message, and that it gets.
- **Left to the deployment**: the name of the branch, and which routines read notes.

## Event pad

The person's [pad](pads.md#an-event-pad) for one calendar event. The record is built. Opening one from an event is planned, in [`event-pads`](../plans/event-pads.md).

| Field | What it is |
| --- | --- |
| `id`, `calendar`, `event` | Which event of which calendar |
| `first_start`, `start` | When it began when the pad was made, and as last seen |
| `title`, `cancelled` | What the event was called as last seen, and whether it was cancelled |
| `lines`, `open_todos`, the body | As for a day note |

It is kept, written and read as a day note is, and gives the bot no item either.

## What is not a contract

- **The proof of an approval.** It is kept in a store of the Desk's own, because a yes only counts if the bot cannot write it ([architecture.md](architecture.md#approvals)).
- **The conversation**, its cards and their answers. They are the Desk's own, as [the table of stores](architecture.md#what-is-the-desks-and-what-is-the-bots) says.
