# Plans

One file per chunk of work, in the specops plan protocol (`.agents/skills/specops/references/plans-protocol.md`). Each plan's frontmatter is the source of truth for its status and what it depends on.

The slices: `chat` first; then `approvals` and `structure`, which each need only `chat`; then `today` and `work-pages`, which need `structure`. Each is usable on its own.
