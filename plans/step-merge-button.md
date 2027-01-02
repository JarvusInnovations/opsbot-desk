---
status: done
depends: [step-card-pr-status]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 60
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

- [x] The button is there only with a token for the repository, and for an open pull request that GitHub would merge.
- [x] Conflicts, branch rules, a branch that is behind, a draft and a state not worked out each say why there is none.
- [x] A check that failed or has not finished is named and takes a second tap, and one that is new takes another.
- [x] The merge is a merge commit of the commit that was shown. A newer one is refused before GitHub is asked, and by GitHub.
- [x] The bot's credential, a request with no identity, another site and development mode are refused.
- [x] Each token does its own work alone, and neither is in the log, the health answer or an error.
- [x] GitHub's refusals (401, 403, 404, 405, 409, 422) and a lost answer are said in plain words.
- [x] Two taps are one merge, and one on a merged pull request is harmless.
- [x] The step is done in the same act, and the bot is woken with its usual item.
- [x] `status` says whose tokens can merge.
- [x] It fits at 390 and 1440 wide, in light and dark.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.
- **Where the bot runs as the server's user, it can open the token's file.** The docs say so, and only a server that is set apart prevents it.

## Notes

- GitHub's documentation asks for Contents (write) alone to merge, and not for Pull requests. SKILL.md says so.
- Checks that the Desk cannot read count as in the way, because they could have failed. It asks for the second tap there too.
- The box that asks for the second tap takes the focus, and not its button. A key pressed twice would otherwise merge over what the box names.
- A tap on what was merged meanwhile, as it was shown, marks the step as done. One that was merged with other commits leaves the step to the person.
- A token file that others can open is refused, as ssh does with a key.
- How a merge stands is no change of a pull request where no token covers it. So the pace of reading stays as it was there.
- A step that names other pull requests in its lines is done by the merge of its link alone. The button says so, and the bot is told which one was merged.

## Follow-ups

- None.
