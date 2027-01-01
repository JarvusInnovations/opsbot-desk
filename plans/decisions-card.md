---
status: done
depends: [references-and-asks, answer-stages, needs-you-home, your-step-card]
specs:
  - specs/model.md
  - specs/architecture.md
pr: 34
---

# Plan: Decisions to confirm

## Scope

The bot asked to have six choices of its own confirmed with an ask, in which the person ticked those to be changed. Ticking what is wrong is the wrong way round, and with nothing to change the card could not be sent.

In: a card on which every choice is kept unless it is flipped, and one tap confirms them all; and an ask that says why it cannot be sent, or takes none of its options where the bot allows it.

Out: changing an answer after it was sent, and making an effort your move (plan `structure`).

## Implements

- `specs/model.md`: Decisions to confirm; Ask; What is open in a thread.
- `specs/architecture.md`: Decisions to confirm and Asks, under *Joining the bot's loop*.

## Approach

1. Follow the ask: a row the card names, one answer as a row of its own, the wake line, the notice, the item, its stages, and the answer held on the page.
2. What the card shows goes by the rules of a step for the person, because the person judges by what they see.
3. The page sends what is changed and the server works out what is kept.
4. They are asks wherever things are counted or ordered, so no other list has to learn of them.
5. One control to a line with both words in it, because two to a line would be twice as many stops for a keyboard and too narrow for a finger.

## Validation

- [x] Six are confirmed with one tap, and the thread needs the person no more.
- [x] Two are changed in the person's words, and the bot's item lists them with what was kept.
- [x] Words are needed where there is no alternative, and the card leads to where they are missing.
- [x] They are answered once, and can be withdrawn until then.
- [x] They are in the drawer, in the count of the list, in what needs the person, and in a notification, as an ask is.
- [x] Nothing hidden gets on the card.
- [x] A backup holds them, and a store from the version before opens in place.
- [x] An ask with nothing ticked says why it waits, and is sent where none is allowed.
- [x] It works by keyboard and with a screen reader, in light and dark, at 390 and 1440 wide.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **The loop's installed scripts have to be updated too.** An older heartbeat script does not know the notice of these answers, so they would reach no bot.

## Notes

- A line that needs words takes the focus to its box. One with an alternative does not, because on a phone the keyboard would come up for nothing.
- There is no "talk about it first" on the card. An ask has nothing like it that could be used here, and the box to write back is right below.
- The name of a row's control says how it stands, and that is also said aloud when it changes, because not every screen reader reads a name that changes under the focus.

## Follow-ups

- None.
