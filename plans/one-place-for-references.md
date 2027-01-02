---
status: done
depends: [step-merge-button, merge-button-review]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 75
---

# Plan: One place for how pull requests stand, a merge from any card, and the details

## Scope

After a merge from a step, other cards of the same pull request took a while to say so. A pull request that a message names could not be merged from its card. And to know what one is about, the person had to open GitHub.

In: one place on the server and one on the page for how items stand, the button on the card under a message, and the details of an item over the page.

Out: a button in the details or on a link in a sentence, anything else one could change at GitHub, and the comments on an item.

## Implements

- `specs/model.md`: References; Merging it from the card.
- `specs/architecture.md`: Reading GitHub; Merging a pull request.

## Approach

1. The rows of `item_references` stay the one place. Every question to GitHub takes a number first, and an answer older than what is kept is dropped. So the look each minute, a merge and a request for details can overlap.
2. A merge writes its result from GitHub's answer, before it reads the pull request again.
3. The page keeps one copy for all chats, where it had one for the open chat and one for the current item of the front page.
4. The merge is split into what is a step's own and what every merge has to pass. Both routes use the second part, on the server and on the page.
5. The details are kept from the answers that were read already, so a mention that is open costs nothing more.

## Validation

- [x] One write reaches the card of a step and that of a message, and each thread is told.
- [x] A merge from either is there before GitHub is read again, and the other card shows it without a reload.
- [x] An older answer, and one on its way during the merge, change nothing.
- [x] The card of a message refuses all that a step refuses: other commits, another branch, conflicts, rules, a draft, checks that were not named, no token, and too many in a minute.
- [x] It answers no step, and is in the log in full without a token.
- [x] The bot can neither look, merge nor read the details, and nothing in a message does either.
- [x] The details open by mouse, keyboard and finger, and close with Escape and by moving away.
- [x] A description brings no picture, no HTML and no link that runs.
- [x] It fits at 390 and 1280 wide, in light and dark.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.
- **Holding a link with a finger was tried in Chromium alone.** The control on the card does the same everywhere.

## Notes

- What was looked at is kept apart for a step and for the cards of messages. A step that is new would else say that there are new commits since a message from days ago.
- A card far up in a chat is on the page without being seen, so it counts as looked at only once it is in sight.
- The card of a pull request under a worker follows the same place and has the details. It has no button, because no message names it there.
- The page still takes the newer of its copy and what came with a message, by the number each has.
- The number on kept answers went up, so what is open is read in full once after the update. What ended before has its details when someone asks for them.
- A merge from a message's card is in the server's log and nowhere else, since there is no answer to keep it with.

## Follow-ups

- None.
