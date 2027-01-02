---
status: done
depends: [markdown-rendering, your-step-card]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 70
---

# Plan: Code in backticks, and copying it

## Scope

A command in a line of a step could not be marked as code, and no code on the Desk could be copied without selecting it. Backticks now make code in every text a person or the bot writes, with one control that copies it.

Out: the rest of Markdown in the texts of a card, the lines of a pad, what a search found, and notifications.

## Implements

- `specs/model.md`: Code; Your step.
- `specs/architecture.md`: Words are never trusted.

## Approach

1. One component, `Code.tsx`, draws code and its control for messages, files, cards and all the rest. The box with a text to copy on a step uses the same hook.
2. A text of a card is split into code and the rest. Only the rest is read for links and for the names of threads.
3. Code binds tighter than a link, as in Markdown. A link can have whole code in its words.
4. Inside a link, a button, a label or a list, the same component leaves the control out.
5. The server refuses a backtick without its pair in what the bot writes for a card, by one pattern in the schemas. The command passes on the reason.

## Validation

- [x] Code with a pair, without one, beside a link, in a link's words and around a link is read as the spec says, and nothing in it is a link or HTML.
- [x] A text without backticks is drawn with the same elements as before.
- [x] With a mouse the control comes up on the line that is pointed at and moves nothing. By keyboard it is reached and pressed. A tap copies on a phone.
- [x] Where the browser refuses, the code is selected.
- [x] Words selected across code have nothing of the control in them.
- [x] An unpaired backtick is refused for each kind of card, with the name of the field.

## Risks / unknowns

- **Not tried on a real phone, nor in Safari or Firefox.** The tests run in Chromium at a phone's width.
- **Between double quotes a shell runs what is in backticks.** The command cannot see that it happened. The skill says to use single quotes.

## Notes

- The control stands on top of the code and not after it. After it, it would cover the next words, and at the end of a line it would make the conversation wider.
- On an approval with several actions the line of each is the name of its box, so code in it is shown and not copied there. A tap on it ticks the box as before.
- Titles of records, steps the harness reports and names of threads are not refused for a backtick alone. Nobody typed them for a card, and a whole list would fail for one.

## Follow-ups

- None.
