# Architecture

How the Desk is built and how it joins an opsbots deployment. Principles are in [principles.md](principles.md); the things it holds are in [model.md](model.md).

## Shape

One small server per bot, on the bot's host, beside the bot's repository.

```
phone or computer ──private network──▶ Desk server ──▶ conversation store (SQLite, attachments)
                                           │
                                           ├──▶ structure store (gitsheets records in the bot's repo)
                                           │
                                           └──▶ wake file ──▶ the bot's loop (heartbeat, post command, due scripts)
```

- **Reach**: over the deployment's private network only. The network's identity is the sign-in. There are no accounts and no public address.
- **Client**: a web app that installs to a phone's home screen, with push notifications. Phone first; the same app at desktop widths.
- **Live updates**: the open page receives new messages, live steps and state changes as they happen. Push covers the closed page.

## Stack

The house styles, with nothing added that they do not need.

| Part | Choice |
| --- | --- |
| Server | Bun, Fastify 5, TypeScript. Bun runs the source; there is no build step. |
| Client | Bun, Vite, React 19, Tailwind CSS v4, React Router v7. The design's colors, sizes and spacing are the Tailwind theme tokens. |
| Conversation store | Bun's built-in SQLite driver, used only inside one store module. |
| Structure store | The gitsheets library, in process. |
| Live updates | Server-sent events. |
| Sign-in | The private network's identity headers, with the server bound to localhost behind the network's own proxy. |
| Running it | From a git checkout, under a service unit the kit renders. No container. |
| Loop-side scripts | Dependency-free Node scripts, as the kit's own are, since they run in the bot's loop and not in the app. |
| Checks and releases | The house CI and release flow. |

## Stores

Decision [0001](decisions/0001-two-stores.md).

- **Structure**: gitsheets records in the bot's own repository: streams, efforts, daily lists, snoozes. The server writes them through gitsheets, one commit per change, with the person as the author of their own changes. The bot writes the same records with its own tools. The kit's recall, due and sync see them like any other sheet.
- **Conversation**: one SQLite file beside the server: threads, messages, cards, live steps, read marks, push subscriptions. Attachments are files next to it.
- **The rule between them**: the conversation store never holds a fact the bot must act on. A thread names its record by id; the record names its thread.
- **Integrity of the conversation store**: one server process is its only writer; it sits on a local disk, never a network one; it runs with write-ahead logging and full synchronous writes. The server runs the store's own integrity check nightly and lands the result on the Desk; a failure is a breaker.
- **Backup**: the structure store is backed up with the repository. The conversation store is backed up through its own online backup call, never by copying the live file, to a place the deployment's host backup covers, together with the attachments. A restore from that backup is part of the first slice's validation.
- **Swappable**: the server reaches the conversation store through one small interface. A deployment may put another database behind it; the default needs no database server.

## Joining the bot's loop

The Desk uses the kit's extension points and adds none of its own.

| Extension point | What the Desk adds |
| --- | --- |
| Heartbeat script | A new message from the person, an answered ask, or a structure change by the person becomes a check item, addressed to its thread. |
| Wake file | The server appends a line when such an item arrives, so the loop wakes at once. |
| Post command | The bot posts to a thread: live steps, an answer, a card. It refuses to continue a message the person stopped. It is the only way the bot writes to the conversation store. |
| Due script | The next snooze return, and the next list release. |
| Wake section | Open asks and what is on today's list, at every cold start. |
| Cycle end | The bot refreshes stream summary lines it has touched. |
| Service unit | The server itself, rendered by the kit like any monitor. |

A message from the person is an instruction only to the extent the deployment's rule card says the Desk's messages are. **Where approvals count is the deployment's decision**: the Desk ships with its messages treated as conversation, and a deployment may name the Desk as a place its approval word is accepted.

## Extensions

Each is optional and off until the deployment turns it on. The Desk is complete without any.

| Extension | Provides |
| --- | --- |
| Projects | Project names and links from an outside source. |
| Asks | Questions from other bots, delivered as asks. |
| Outside conversations | A reference to a thread in a team chat tool, shown as a link. |
| Burn | Tokens spent per day and week, by stream, effort and project, and by who spent them. Shown as a quiet line. No budgets. |
| Agent runs | Which agent is working on an effort, with its live steps and a stop control. |

An extension is a small module with a declared shape. It reads; it does not write to the stores except through the server.

## Distribution

- The server and the client live in this repository.
- The loop side ships as a kit skill in this repository: the heartbeat script, the post command, the due script, the wake section, the unit template. A deployment installs it with the skills tool and turns it on in its settings.
- The name a person sees is a setting. "Desk" is the default.

## What it is not

- Not a team tool. One person, their bot, their work.
- Not a replacement for the bot's presence in team chat.
- Not a planning system for projects that have one.
