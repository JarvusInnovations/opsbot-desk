---
status: done
depends: [step-merge-button]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 64
---

# Plan: What a security review found in the button that merges

## Scope

An independent review found no way for the bot to start a merge. It found five ways for the person to merge something else than they meant, or to know too little of it afterwards. All five are closed before anyone sets a token.

In: the branch, what the person looked at, commits without checks, the words of the button, the log and the record.

Out: anything that the Desk cannot do where the bot runs as the server's user. The docs say what helps there.

## Implements

- `specs/model.md`: Merging it from the card.
- `specs/architecture.md`: Merging a pull request.

## Approach

1. The branch, the repository's name and the number are read with the pull request and kept with its answer.
2. What the person looked at is two columns of the step, written by one route of theirs. The page sends the first look by itself and any later one on a tap. The server compares the merge with it.
3. What speaks against a merge stays in the one file that the page and the server share. It learns of skipped and missing checks and of reviews.
4. What was merged is kept as data with the answer, and its words for the bot stay as they were.

## Validation

- [x] A pull request that is aimed at another branch after the look is refused, and shown.
- [x] New commits that the feed brings take a look and then a tap, also after a reload and on a second device.
- [x] A merge of what the person did not say they saw is refused by the server, whatever the page sends.
- [x] The bot cannot say what the person looked at.
- [x] No check on a commit takes a second tap where the repository has had some or that is not known, and none where it never had one.
- [x] A review that asks for changes takes a second tap.
- [x] The button and the second one name the repository, the number and the branch by GitHub's words.
- [x] The log and the step's answer have the repository, the number, both commits, the branch, what it was merged over and who tapped, and no token.
- [x] A store from the version before opens in place.
- [x] It fits at 390 and 1440 wide, in light and dark.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **GitHub's merge request cannot name the branch.** A change within the last moment is only seen afterwards.
- **GitHub itself was not asked.** The tests use a stand-in that was written from its documentation.

## Notes

- A reload or a second device never counts as a look, so the card can ask for one tap too many, and never for one too few.
- The page tells the server the first look only while it is in sight, and keeps it until the server has it.
- GitHub does not say whether a check is still to come. The Desk works it out from whether there ever was one, which costs up to three requests, and only for a commit without any.
- In a private repository whose check runs the token cannot read, it stays unknown whether there ever was a check. A commit without one takes two taps there.
- The branch is asked for once more after a merge, so the record is right even when it changed in the last moment.

## Follow-ups

- None.
