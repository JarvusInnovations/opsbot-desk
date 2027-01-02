---
status: done
depends: [your-step-card, references-and-asks]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 51
---

# Plan: Pull requests on the "your step" card

## Scope

A step often asks the person to merge a pull request. Its card showed only an address, so the person had to open GitHub to see whether it was ready, or already merged.

In: the state of the pull requests a step leads to, on its card, and conflicts as a part of the state of every pull request.

Out: issues on a step card, and a step that is done by itself when its pull request is merged.

## Implements

- `specs/model.md`: References; Your step.
- `specs/architecture.md`: Reading GitHub.

## Approach

1. A step's pull requests are mentions of its message, so the follower, the feed and the page's store of references work as they are.
2. A mention no longer means that the thread has a card of the item. Whether it has one is asked of the cards.
3. The card uses `ReferenceCard` for the link and `ReferenceLink` in the lines. What is not known is the link from before.
4. Whether a pull request has conflicts is in an answer the Desk reads already. It is kept with that answer, as the list of checks is, so there is no new column.
5. The mark on kept answers changes once, so that open pull requests are read in full again.

## Validation

- [x] A step whose link is a pull request shows its card when it is open, a draft, in conflict, merged or closed, and with its checks passing, failing or running.
- [x] Each pull request in the lines shows how it stands, also when there are several.
- [x] A change shows on the open page without a reload.
- [x] A merged pull request is named next to the answers, and the step still waits for one.
- [x] One that cannot be read is a plain link. A step with any other link is as before.
- [x] A step makes no card of the item, and takes none from a later message that names it.
- [x] The steps of a store from before are followed after the first start.
- [x] It fits at 390 and 1440 wide, in light and dark.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub works out conflicts only after it is asked.** The next look comes a minute later, once.
- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.

## Notes

- Conflicts show on every pull request card, short link and row of the drawer, because all of them are drawn from the same facts.
- When the text of a message names the pull request its step leads to, the thread's card of it stands below the step as well. Without it the drawer would not list the pull request.
- Once the person has answered, the card shows neither the link nor the pull request, as it did with the link before.
- A pull request that cannot be read counts as not merged where the card says how many were.

## Follow-ups

- None.
