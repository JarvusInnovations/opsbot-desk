---
status: in-progress
depends: [your-step-card, references-and-asks]
specs:
  - specs/model.md
  - specs/architecture.md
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

- [ ] A step whose link is a pull request shows its card when it is open, a draft, in conflict, merged or closed, and with its checks passing, failing or running.
- [ ] Each pull request in the lines shows how it stands, also when there are several.
- [ ] A change shows on the open page without a reload.
- [ ] A merged pull request is named next to the answers, and the step still waits for one.
- [ ] One that cannot be read is a plain link. A step with any other link is as before.
- [ ] A step makes no card of the item, and takes none from a later message that names it.
- [ ] The steps of a store from before are followed after the first start.
- [ ] It fits at 390 and 1440 wide, in light and dark.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub works out conflicts only after it is asked.** The next look comes a minute later, once.

## Notes

## Follow-ups
