---
status: done
depends: [chat]
specs:
  - specs/model.md
pr: 18
---

# Plan: Open a thread at what is new

## Scope

A thread with unread messages opened at its end, so the person had to scroll up to find where the new part begins. Open it at a line above the first unread message.

Out: a control to jump to what is new, and any change to what counts as unread. A thread that is already open when the app comes back to the front is not opened again, so it gets no new line.

## Implements

- `specs/model.md`: Thread, *A thread with something unread opens at it*.
- `design/README.md`: the rule for the line.

## Approach

1. Server: the newest page of messages says, for the person, which message is the first unread one and how many there are. The same query gives the count in the list. Nothing new is stored.
2. Client: the page keeps what the first answer said until the thread is left, so marking it read changes nothing on screen. A first unread message from an earlier page is loaded, as one a search leads to is.
3. Client: one hook puts the line in its place after each render and each change of size, before it is painted. It measures from the top of the scrolling box, which starts below the header. It lets go at the person's first wheel, touch, press or key there, or at a scroll it did not make.
4. Where the line and all after it fit, its place is the end, and the thread follows its end as before.

## Validation

- [x] The first unread message follows from the read mark: not from steps alone, not from the person's own messages, and none when all is read.
- [x] On a phone and a desktop, a long thread opens with the line 12 to 16 pixels below the header, and stays so when it is marked read.
- [x] What is new and fits is shown from the end, and so is a thread with nothing new. The next time there is no line.
- [x] Pictures that take their height late, above and below the line, do not move it. The test fails without the watch on sizes.
- [x] A scroll is never undone, by what grows or by what lands.
- [x] A link to one message goes to that message.
- [x] A chat the person just started follows its end, however soon the answers come.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Not tried on a real phone.** The tests use Chrome at a phone's size. Safari, a notch and the on-screen keyboard are untested.
