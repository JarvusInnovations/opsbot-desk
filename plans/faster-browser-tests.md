---
status: done
depends: [jump-to-latest]
specs:
  - specs/model.md
pr: 73
---

# Plan: Browser tests in under five minutes

## Scope

The browser tests took 20 minutes of every pull request, and grew with each. They are worth having: of the 26 runs that failed, 16 had found a real defect.

In: where the time goes, the time itself, and the one test that still failed now and then because of a defect.

Out: taking tests away, and the unit tests.

## Implements

- `specs/model.md`: Thread. New messages never pull the reader down.

## Approach

1. Look at every run there was: what failed, why, and where the time went. The numbers are in the pull request.
2. Most of the time was spent waiting for the six seconds in which an answer can be undone. The tests move the page's clock instead.
3. The files run side by side, one for each core, and CI runs four groups on machines of their own. A test's group follows from its name. One check with the old name sums them up.
4. A render between a scroll and its event still took the conversation to be at its end, and led back there. The page compares where the conversation is with where it left it before it follows the end.

## Validation

- [x] The browser checks of a pull request end in under five minutes.
- [x] Every test there was still runs, each in exactly one group.
- [x] A scroll is kept when the page is drawn before it is heard. The test fails without the fix.
- [x] Several runs in a row pass with no retry.

## Risks / unknowns

- **A clock that is moved is not a clock that runs.** Something that only shows while time passes by itself would not be seen. The time to undo itself stays tested: what was undone sends nothing once it passed, and what was not is sent.
- **The test that nothing white is painted** failed once in 120 runs, and the cause was not found. A thousand frames of reloads on a busy machine had none.

## Notes

- No test was removed or runs less often. Once nothing waits, the longest group is two minutes, so there is nothing left to gain by it.

## Follow-ups

- None.
