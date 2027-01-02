# Plans

One file per chunk of work, in the specops plan protocol (`.agents/skills/specops/references/plans-protocol.md`). Each plan's frontmatter is the source of truth for its status and what it depends on.

The slices: `chat` first, and the many small plans that daily use of it asked for. Then the front page and what follows from it, each usable on its own, in this order: `front-page`, `contracts`, `day-order`, `snooze`, `everything`, `streams`, `projects`, `pinned-work`. The front page stands only on what is built. `contracts` is the base of what comes after: the Desk reads and writes the bot's records through declared contracts (`specs/contracts.md`, decisions 0001 and 0002), and the task list moves onto it first.

`today` and `structure` were cancelled before they were started, and each says in its notes where its parts went. `work-pages` became `pinned-work`, and `efforts` became `projects`.

Pads are a set of their own, beside those: `pad-records` and `calendar-reader` need nothing. `pad-editor` needs `pad-records`, and is built against the contract written in that plan, so the two start together. Then `pad-send` and `pad-bot-lines`, and `event-pads`, which needs the editor, the calendar reader and the front page.
