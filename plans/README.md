# Plans

One file per chunk of work, in the specops plan protocol (`.agents/skills/specops/references/plans-protocol.md`). Each plan's frontmatter is the source of truth for its status and what it depends on.

The slices: `chat` first, and the many small plans that daily use of it asked for. Then the front page and what follows from it, each usable on its own, in this order: `front-page`, `records-contract`, `day-order`, `snooze`, `everything`, `streams`, `efforts`, `pinned-work`. The front page stands only on what is built. The rest follow decision 0002: the bot keeps efforts, streams and the daily list, and tells the Desk. `records-contract` is how: a declared mapping of the bot's sheets, and a script that tells at the end of every cycle.

`today` and `structure` were cancelled before they were started, and each says in its notes where its parts went. `work-pages` became `pinned-work`.

Pads are a set of their own, beside those: `pad-records` and `calendar-reader` need nothing. `pad-editor` needs `pad-records`, and is built against the contract written in that plan, so the two start together. Then `pad-send` and `pad-bot-lines`, and `event-pads`, which needs the editor, the calendar reader and the front page.
