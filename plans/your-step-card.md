---
status: in-progress
depends: [references-and-asks, answer-stages, open-items-drawer]
specs:
  - specs/model.md
  - specs/architecture.md
---

# Plan: The "your step" card

## Scope

The bot sometimes waits on something only the person can do, such as creating a token. An ask does not fit, because there is nothing to choose, and an approval does not, because there is nothing to permit.

In: a card for such a step, its three answers, a short text back, the bot's check of a Done, and its place in the drawer, the count, the stages and the loop.

Out: what makes an effort your move (plan `structure`), and a view across all chats.

## Implements

- `specs/model.md`: Your step; What is open in a thread; The stages of a message.
- `specs/architecture.md`: Steps for the person, under *Joining the bot's loop*.

## Approach

1. Follow the ask wherever it fits: a row the card names, answers as rows of their own, the wake line, the notice, the item, and the answer held on the page.
2. An answer has an id of its own. It is what its stages go by, and the later ones have a key of their own, because a key the loop has seen is dropped.
3. Each check is kept with the Done it is about.
4. When a step is open is said once, in the file both sides use. The list and the open items carry when a step that was put off comes back.
5. The known beginnings of credentials move to a file of the skill, which the hook, the server and the page read.
6. The schema of cards tells the kinds apart by name, so a refusal is about the kind that was posted.

## Validation

- [ ] A step with everything on it is posted from the command, and several go on one message.
- [ ] Done, Can't and Later each work, can be undone, and arrive as items, also the second and third answer of one step.
- [ ] A text the bot asked for is required, arrives, and is refused when it looks like a credential.
- [ ] A check closes the card, or opens it again with what the bot saw, and the card keeps the history.
- [ ] A Later leaves the count and the drawer and comes back when its day begins, with no reload.
- [ ] The bot can withdraw it, and an answer is then refused.
- [ ] Nothing hidden gets on the card, and nothing on it is HTML.
- [ ] A backup holds all of it, and a store from the version before opens in place.
- [ ] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [ ] The repository's checks pass in CI.

## Risks / unknowns

- **A secret with no known beginning is not recognized.** The card says never to paste one.

## Notes

## Follow-ups
