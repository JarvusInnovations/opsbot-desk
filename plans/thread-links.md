---
status: done
depends: [done-card, record-thread-link, archive-threads]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 46
---

# Plan: Links to other threads

## Scope

The bot says "we settled that in the other chat", and the person has to look for it. Give it a way to link a thread, archived or not, that shows what the thread is called now and leads there.

In: the name of a thread in words, as a chip in messages and on the cards; the address of a thread pasted by the person; `post --thread-link`; a warning for one that is not there.

Out: picking a thread in the box to write in, and a list of the threads that link to one.

## Implements

- `specs/model.md`: Links to other threads.
- `specs/architecture.md`: Links to other threads, and its row under *Joining the bot's loop*.
- `design/README.md`: another chat among words.

## Approach

1. The name follows that of a record, `tasks:call-the-hut`: `thread:<id>`. A second kind of brackets would be a second convention.
2. `thread-links.ts` finds the names, for both sides. Nothing is stored but the words.
3. `GET /api/threads/:thread/links` answers for a whole thread, as `/records` does, and the page asks again at the same moments.
4. The cards draw their plain text through one component that makes chips. In a control, which can hold no link, and in names for a screen reader, the title stands.

## Validation

- [x] A chip shows the icon and the title, and follows a rename, an archiving and what is unread without a reload.
- [x] An archived one is muted, says so, and stays archived when it is opened.
- [x] One with a message opens the thread there and marks it.
- [x] An unknown one is plain words, and the command warns and posts.
- [x] The cards, the rows, the chat list and a notification show the title and never an id.
- [x] A pasted address of this Desk is a chip, and one of another site is not.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- None.

## Notes

- The cards draw plain text and no Markdown, so only the chips were added there. An approval request stays as typed.
- A row in a list of all threads knows the titles of the threads that the page has loaded. Of any other it says "another chat".

## Follow-ups

- None.
