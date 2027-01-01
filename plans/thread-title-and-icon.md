---
status: done
depends: [open-items-drawer]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 26
---

# Plan: A title and an icon for each thread

## Scope

The bot gives each thread a title and one emoji, and the person can change both on the page.

In: `thread title`, `threads` and `post new --icon` for the bot, the habit in the skill, editing in the header, the icon in the list and in notifications.

Out: an icon in search results and in the browser's tab, and colors or pictures as icons.

## Implements

- `specs/model.md`: The title and the icon.
- `specs/architecture.md`: Joining the bot's loop, the title command.
- `design/README.md`: a chat's icon.

## Approach

1. Store: one migration adds a column for what each setter called a thread. `title` stays what is shown, so nothing that reads it changes. Every thread there is keeps its title, as `auto`.
2. One emoji is what Unicode lists as one (`\p{RGI_Emoji}`), checked on the server alone. The page shows the server's words when it refuses.
3. A change of the bot's to a field the person set is refused whole, with the fields the person holds.
4. A notice of its own, `thread.named`, makes each open page ask for the list again. It does not touch the thread's place or its time.
5. The open chat can be one that is not in the list. Then the page asks for its title and icon apart.
6. Skill: the habit in `SKILL.md`, and the two commands in the command reference.

## Validation

- [x] One emoji is taken, flags, skin tones and joined ones included. Words, several emoji and hidden characters are refused.
- [x] What the person set is not changed by the bot, and giving it back shows what the bot had set.
- [x] A store from before keeps its titles, and a backup brings back who set what.
- [x] A change shows on every open page, and is never unread, pushed or a check item.
- [x] The title is edited in place and the icon is picked, by keyboard and by touch, at 390 and 1440 wide, in light and dark.
- [x] The titles in the list are in line with and without icons.
- [x] The repository's checks pass in CI.

## Notes

- "No icon" and giving the icon back are two controls. With one of them, either the bot's icon would come back when the person wanted none, or they could never hand it back.
- `post new --title` follows the same rule as every title now: 80 characters, where it took 200.
- Naming left the steps of *Structure on a thread*. Each of those leaves a line in the conversation, and this must not.
- A new emoji that the server's copy of Unicode does not list yet is refused until Bun is updated.

## Follow-ups

- None.
