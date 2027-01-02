# Contracts

> The task, the day note and the event pad are built. The project, the stream and the daily list are planned, and their sheets and their mapping are checked already. Each field below says which it is.

The records the Desk works on, and what the Desk and the bot may count on in each. Principles are in [principles.md](principles.md), what the person sees of each record is in [model.md](model.md), and how the server reads and writes them is in [architecture.md](architecture.md#the-bots-records). Why it is done this way: [0001](decisions/0001-two-stores.md) and [0002](decisions/0002-the-bot-keeps-structure.md).

## What a contract is

The Desk ships a set of record contracts. They come from our own practice of working with an ops bot, and they are opinionated: they say how tasks, projects, streams, a day's order and a day's notes are kept to get the most out of the Desk.

- **The records are the bot's.** Each is a gitsheets record in the bot's repository (principle 14). The Desk keeps no copy.
- **A contract says five things**: what the record is for, the fields and states the Desk relies on, what the Desk writes and when, what the bot is expected to do with a change, and what is left to the deployment.
- **A deployment maps each contract to a sheet of its own**, in its settings: which sheet, and which of its fields is which field of the contract.
- **Fields beyond the contract are the deployment's.** The Desk does not show them, and a write of the Desk's leaves them as they are.
- **`status` checks the mapping against the contract.** For each contract it says in one sentence that it fits, that it is not mapped, or what is missing. `install` does the same check.
- **A sheet fits only when its definition is plain data.** One with an expression in it that gitsheets would run is not used, because the server runs nothing that comes out of the repository.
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
| `thread` | The thread it came from or is talked about in, and the message there, if any | Built |
| Whether it needs the person now | A field, or a simple rule over fields, named in the mapping. Without a rule, each open task does | Built |
| `state` | `open` or `done`. The mapping says which words of the sheet stand for each | Built |
| `done_note` | The person's words with a Done, if any | Built |
| `done_on` | The day of the Done, where the sheet keeps it. Many a sheet asks for it once a task is done | Built |
| `project`, or `stream` | Where it belongs: a project, or straight a stream when it is upkeep. One of the two, or neither | Planned |

- **The Desk writes**: a Done, which sets the state with the note and the day, once the time to undo is over, and the thread when a thread is started from the task. A deployment that has not mapped its tasks gets a Done as an item for one more release, and its bot writes both.
- **The bot is expected to** do what follows from a Done in its own records: the next date of a task that repeats, what waited on it. Where it finds the task not done, it opens it again and says why in the thread.
- **A [card that is a task's face](model.md#a-card-that-is-a-records-face)** is answered as before, and that answer goes to the bot as an item.
- **Left to the deployment**: every other field, how a task repeats, where tasks come from, and which of them are the person's.

## Stream

A standing part of the person's life or work. It is tended, not finished: it has no done-when, no state and no end. [model.md](model.md#stream) says what the person sees. All of it is planned.

| Field | What it is |
| --- | --- |
| `id` | Names the record in its sheet |
| `name` | What it is called |
| `chats` | The threads that belong straight to it, as upkeep. A thread that belongs to a project is not listed here |
| `summary` | One line on how it stands, if any, with when it was last kept |

- **The Desk writes**: a thread filed straight under it or taken out, and a new stream the person asked for.
- **The bot is expected to** file threads by itself where it is plain, and to keep the summary line of a stream it touched current.
- **Left to the deployment**: which streams there are, and anything else on them.

## Project

A piece of work that ends. It lives in one stream at most. [model.md](model.md#project) says what the person sees. All of it is planned.

| Field | What it is |
| --- | --- |
| `id` | Names the record in its sheet |
| `name` | What it is called |
| `stream` | The one stream it lives in, if any |
| `done_when` | One checkable sentence |
| `state` | `moving`, `waiting` or `finished` |
| `evidence` | What settled it and where to see it. Required once it is `finished` |
| `chats` | The threads that belong to it. Any number, and a thread belongs to one project at most |
| `external` | Optional. A link or a key to the same project in another system that the deployment keeps |

- **The Desk writes**: a new project the person makes, a thread put into it or taken out, its done-when, and `finished` with the evidence when the person finishes it from the card that says all is done.
- **A project without a stream is complete.** It is shown in a group of its own wherever projects are grouped by stream. Where several of them gather around one thing, the bot may suggest a stream for them. It files none by itself for that.
- **`state` is a stored field that the bot keeps.** Whose move a project is, is worked out from its threads and is no field of it.
- **The bot is expected to** write a project itself when the two agree on one in a thread, to keep `state` true to how the work stands, to give the evidence on the card, and never to set `finished` without evidence.
- **`external` is shown as a link and nothing more.** The Desk never reads the other system, and nothing in this contract depends on it. What is linked there, and how the two are kept in step, is a deployment's own.
- **Left to the deployment**: steps, plans and anything else it keeps on a piece of work.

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
- **The Desk writes** every save, and the lines the bot adds through the server, [when the person asks or a routine says so](pads.md#the-bot-and-the-pads).
- **A change gives the bot no item** (principle 15). The bot is free to read a day note, and reads it when the person asks or in a routine that says so. A line the person [sends to the bot](pads.md#send-to-the-bot) is a message, and that it gets.
- **Left to the deployment**: the name of the branch, and which routines read notes.

## Event pad

The person's [pad](pads.md#an-event-pad) for one calendar event. Built.

| Field | What it is |
| --- | --- |
| `id`, `calendar`, `event` | Which event of which calendar |
| `first_start`, `start` | When it began when the pad was made, and as last seen |
| `title`, `cancelled` | What the event was called as last seen, and whether it was cancelled |
| `lines`, `open_todos`, the body | As for a day note |
| `annotations` | Optional. A list of a few labels with short values, such as `room: 3B` |

- **It is for an event that is actually a meeting**, as [pads.md](pads.md#the-calendar) says which those are. The row of such an event on the front page is for two things: its join link, and this pad.
- It is kept, written and read as a day note is, and gives the bot no item either.
- **An event is no record by itself.** The calendar is not copied into records. An event gets a record only when the person takes notes on it, or when the bot has something to attach to it, which is an annotation.
- **`annotations` is a list, each with a `label` and a `value`**, both free text. It is no table of keys, because a record's keys are sorted when it is written and the order would be lost. The bot writes them, or the person's own tooling does, through the Desk's command. The Desk shows each in the pad's header as a label and its value, in the order given, and does not interpret them. A value that is an `http` or `https` address is shown as a link.
- **The limits are small**: at most 6, each a label of 30 characters and a value of 300, on one line and with nothing hidden in either.
- **The bot may make the record only to carry annotations.** That puts nothing in the pad's outline, and the pad is blank until the person types.
- **What a deployment uses annotations for is its own**, and is not described here.
- The join link is not a field of this record. It is read from the calendar each time, and is never kept in the bot's repository.

## What is not a contract

- **The proof of an approval.** It is kept in a store of the Desk's own, because a yes only counts if the bot cannot write it ([architecture.md](architecture.md#approvals)).
- **The conversation**, its cards and their answers. They are the Desk's own, as [the table of stores](architecture.md#what-is-the-desks-and-what-is-the-bots) says.
