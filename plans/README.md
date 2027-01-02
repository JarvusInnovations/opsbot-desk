# Plans

One file per chunk of work, in the specops plan protocol (`.agents/skills/specops/references/plans-protocol.md`). Each plan's frontmatter is the source of truth for its status and what it depends on.

The slices: `chat` first; then `approvals` and `structure`, which each need only `chat`; then `today` and `work-pages`, which need `structure`. Each is usable on its own.

Pads are a set of their own, beside those: `pad-records` and `calendar-reader` need nothing. `pad-editor` needs `pad-records`, and is built against the contract written in that plan, so the two start together. Then `pad-send` and `pad-bot-lines`, and `event-pads`, which needs the editor and the calendar reader.
