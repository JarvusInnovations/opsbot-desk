# opsbot-desk

The Desk: one structured place where a person and their ops bot drive work together.

It is a small app that any [opsbots](https://github.com/JarvusInnovations/opsbots) deployment can opt into. Chat threads are the base unit. A thread starts on a whim and gains structure only when it earns it: a done-when makes it an effort, a stream gives it a home, projects tag it. A daily list lays out one path through the day, and everything else stays one tap behind it.

Status: the first slice, chat, is being built. The specs and plans in this repository say what comes next and in what order.

| Directory | What is in it |
| --- | --- |
| `specs/` | What should be true |
| `plans/` | The work in flight |
| `design/` | The clickable mock and its design notes |
| `server/` | The Desk server: Bun, Fastify, SQLite |
| `client/` | The web app: Vite, React, Tailwind |

## Work on it

Tools come from [asdf](https://asdf-vm.com/), pinned in `.tool-versions`.

```bash
asdf install
bun install
```

Each package has the same scripts: `lint`, `format`, `format:check`, `typecheck` and `test`. CI runs them all.
