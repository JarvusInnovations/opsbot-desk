---
status: in-progress
depends: [step-card-pr-status]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: Merging a pull request from its step

## Scope

The person spends a lot of time opening pull requests only to press merge. The card of such a step already shows how the pull request stands. Now it can merge it as well, in their name, with a token they gave for that.

In: the button on a step whose link is a pull request, the one route behind it, the setting for its tokens, and the docs.

Out: merging from any other card, other merge methods, merge queues and stacks, deleting branches, and everything else one could change at GitHub.

## Implements

- `specs/model.md`: Your step; Merging it from the card.
- `specs/architecture.md`: Merging a pull request.

## Approach

1. Whether it can be merged, and its latest commit, are in an answer the Desk reads already. They are kept with that answer. The mark on kept answers changes once, so that open pull requests are read in full again.
2. The page gets them with the reference, and only where there is a token to merge with. So the page needs no setting.
3. What is in the way of a merge is worked out in one file that the page and the server share. The page sends back what it named, and the server takes the tap for that and nothing else.
4. Only `server/src/merges.ts` opens a token that can merge, and only it sends anything but a read.
5. The step is answered by the same code as a Done, so the bot's side does not change.

## Validation

- [ ] The button is there only with a token for the repository, and for an open pull request that GitHub would merge.
- [ ] Conflicts, branch rules, a branch that is behind, a draft and a state not worked out each say why there is none.
- [ ] A check that failed or has not finished is named and takes a second tap, and one that is new takes another.
- [ ] The merge is a merge commit of the commit that was shown. A newer one is refused before GitHub is asked, and by GitHub.
- [ ] The bot's credential, a request with no identity, another site and development mode are refused.
- [ ] Each token does its own work alone, and neither is in the log, the health answer or an error.
- [ ] GitHub's refusals (401, 403, 404, 405, 409, 422) and a lost answer are said in plain words.
- [ ] Two taps are one merge, and one on a merged pull request is harmless.
- [ ] The step is done in the same act, and the bot is woken with its usual item.
- [ ] `status` says whose tokens can merge.
- [ ] It fits at 390 and 1440 wide, in light and dark.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.
- **Where the bot runs as the server's user, it can open the token's file.** The docs say so, and only a server that is set apart prevents it.
