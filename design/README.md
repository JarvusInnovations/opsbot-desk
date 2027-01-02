# Design

The Desk's look and behavior, as one clickable mock. The app is built to match it, slice by slice.

| File | What it is |
| --- | --- |
| `h-chat.html` | The mock's source: markup, styles and behavior. |
| `data-h.js` | Its sample data. Every person, project, message and date in it is invented. |
| `board-mock-h-chat.html` | The two above in one file. Open this one in a browser. |

The mock shows the whole app: Today, Chat and Everything, threads, structure, snooze. Each plan in `plans/` says which part it builds. When the mock and a spec disagree, the spec wins.

To look at one screen directly, add a hash: `#chat`, `#chat&w=train` (a thread), `#everything`.

## Tokens

The app's Tailwind theme (`client/src/index.css`) carries these values. A screen uses a token and never a raw color or size.

### Color

Light and dark are two sets of values for the same names. Dark is chosen by the device.

| Token | Mock | Light | Dark | Used for |
| --- | --- | --- | --- | --- |
| `page` | `--bg` | `#f1f4f4` | `#101415` | The page, and boxes set into a card |
| `card` | `--card` | `#fbfcfc` | `#1b2123` | Raised surfaces: the thread, inputs, sheets |
| `soft` | `--soft` | `#e4e9e9` | `#262e30` | The person's own messages, a selected row, hover |
| `ink` | `--ink` | `#182022` | `#eaeeed` | Text, focus rings, counts |
| `muted` | `--mut` | `#4f5b5e` | `#a6b1b2` | Secondary text and quiet icons |
| `line` | `--line` | `#d3dada` | `#2e3739` | Dividers, which only tidy the layout |
| `control` | `--ctl` | `#748184` | `#758487` | The outline of anything that can be tapped |
| `go` | `--go` | `#b54900` | `#e07f36` | The accent |
| `done` | `--done` | `#1b7443` | `#5fc58c` | Done |
| `new` | none | `#c8172f` | `#ff6166` | Only the line above what is new, and its words |
| `ref-open`, `ref-ended`, `ref-closed`, `ref-pending` | none | `#1a7f37`, `#8250df`, `#cf222e`, `#9a6700` | `#3fb950`, `#ab7df8`, `#f8655d`, `#d29922` | Only the drawing of a pull request or an issue |

**One accent.** `go` marks the one main action on a screen, and the small dot that says something needs the person. Nothing else is that color. The Chat slice has no main action, so a chat screen shows no accent unless something needs attention.

**Green only means done.** It is never a brand color, a success tint on a button, or a sign that something is online. The one exception is the small drawing of a pull request or an issue, which has the colors GitHub gives it, because that is how people know it.

**Red only says new.** `new` is for the line above the first unread message and nothing else. It is not a sign of an error: what went wrong is said in words, in `ink`. The red in the drawing of a pull request or an issue is `ref-closed`, a token of its own.

**Color never speaks alone.** A state always has a word, a shape or an icon beside its color. Unread is a heavier title and a count. The selected thread has a bar on its left edge.

### Type

The device's own sans-serif, with tabular numbers everywhere so times and counts do not shift.

| Token | Size | Weight | Used for |
| --- | --- | --- | --- |
| `label` | 0.8rem | 700, capitals, 0.14em spacing | Section labels, the date, counts |
| `hint` | 0.92rem | 400 to 600 | Second lines, times, buttons |
| `body` | 1.0625rem | 400 | Messages, row titles at 600 or 800 |
| `lead` | 1.3rem | 800, -0.01em spacing | Screen and thread titles, and the second heading of a file |
| `heading` | 1.6rem | 800, -0.015em spacing | The first heading of a file that is read |
| `title` | 2.3rem, wider screens 2.8 and 3.2rem | 800 | The current item on Today. One of more than 100 letters has `heading`, and so has one with a long word on a phone |

Message text has a line height of 1.45 and a column no wider than 42rem. A file that is read has the same column and a line height of 1.55. In a message, headings stay at `body` and `hint` and differ by weight.

### Space

One scale: `0.25`, `0.5`, `0.75`, `1`, `1.5`, `2` and `3rem`. On Tailwind's default scale these are 1, 2, 3, 4, 6, 8 and 12. The edge of the page is 1rem on a phone.

### Corners

| Token | Size | Used for |
| --- | --- | --- |
| `card` | 1.1rem | Cards, message bubbles, sheets |
| `input` | 0.9rem | The drop box, step boxes, cards inside a message |
| full | pill | Buttons, chips, counts |

The person's bubble has one tight corner, 0.35rem, at its lower right.

## Rules the mock follows

- **Tap targets are at least 2.75rem (44px)** in both directions, including icon buttons and the "worked for" line.
- **The viewer** has a `card` bar at the top with the name, then the controls, Close last, and `page` behind what it shows. On a phone it covers the screen. On a desktop a picture still does, and a web page is a sheet with the chat around it.
- **Files over a chat.** While files are dragged over it, a layer of `card` at 85% covers the whole view, with a dashed edge in `ink` and the words Drop to attach. It comes and goes at once, without motion.
- **Safe areas.** The top bar, the bottom bar and the thread's composer add `env(safe-area-inset-*)` to their own padding, so nothing sits under a notch or a home bar.
- **The app never moves in its window.** Only the list, the conversation, the drawer and a sheet scroll, each in its own place. Each is `relative`, so that nothing placed in it reaches out of it, and the whole is clipped. A script sets the scroll of one such place, and never uses `scrollIntoView`.
- **Focus is always visible**: a 3px ring in `ink`, 2px away from the control. The drop box shows the ring around the whole box.
- **Reduced motion.** Motion only explains a change or a state: the thread sliding in, the step in progress pulsing, the drawing beside a state. With `prefers-reduced-motion` all of it is off and nothing is lost.
- **Borders have two jobs.** `control` when the edge is what says "tap here", `line` when it only separates.
- **Raised is lighter.** Depth comes from the surface color. The one shadow is the thread panel's edge while it covers a page.
- **Long text gives way before controls do.** Titles in a list are cut with an ellipsis on one line, a thread's title on two. Buttons never shrink.
- **What the bot is doing** is one `label` line in `muted` above everything, and the stage of a message is the same under its bubble, on the right. Neither has a color. Each has a small drawing for its state, below: before the words in the top line, and after them under a bubble, where it keeps its place at the edge. In the top line the time comes before the bot's words, so a narrow screen cuts the words and not the time.

- **A chat's icon** is an emoji in the device's own font, at 1.2rem, in the first column of its row. Without one the drawing of a chat has that place, so all titles begin at the same edge. In the header it is a control of its own before the title, and a quiet drawing of a face when there is none. The title there is a control too, with a small pencil in `muted` after it.
- **A chat's row shows the stage of what is in progress** with the same drawing, in `muted`, on the row's third line after the chip. The word Working takes that place when the steps begin. The line is as high with the drawing as without, and the title keeps its width.
- **Open work** has its drawing in the same place on the row, after the stage, with a number when there are several.
- **A card of work** is smaller than the other cards: the label and its kind, a line with how it stands, and the last step, cut to one line, so the card keeps its height while steps go by. Its edge is dashed when it has been quiet for a while. Work that has ended has no box, and is one line of `hint` text.
- **A reference** has its drawing before its short name, 16px, in the line of the words. The mark for its checks is beside the drawing's foot: a disc, a cross or a ring. Its card is the thinnest one: the title on one line, and how it stands in `label`. What has ended has no box.
- **The checks on that card** are `label` lines under its words, without space between them, each with a 10px shape: a cross when it failed, a struck ring when it was cancelled, a ring with a gap that turns while it runs, a thin ring while it waits, a disc when it passed and a dash when it was skipped. A name is cut with an ellipsis. What is over eight is a line of its own, in line with the names. The lines are as close on a phone as on a desktop, which is the one exception to the size of a tap target, so there they are no targets: with a coarse pointer the whole list is one link to the checks of the pull request, at least 2.75rem high. With a fine pointer each line leads to its own check.
- **An open ask** has an `ink` edge, as an open approval request does. Each option is a control across the card. The one recommended has a heavier edge and the word.
- **Decisions to confirm** have the edge of an open ask. Each is one row between rules: its number in `muted`, the statement in `hint`, and at the right one control with the words Keep and Change, in `label`. The one that holds has a ground: `soft` for Keep, which is quiet because it is the rule, and `ink` for Change. The pill is drawn lower than 2.75rem, and what can be tapped is not. What belongs to a row is under its statement. Once it is answered, a kept row has the check in `done` and a changed one a pencil.
- **A control that cannot be used yet says why** in `hint` beside it.
- **The line above what is new** is a rule across the column with the words New, or 3 new, in `label` at its left, both in `new`. The words have a contrast of at least 4.5 to 1 on `card`. The thread opens with it 0.875rem below the header, and so does one that is already open when the app comes back into sight with something new in it. It does not have the accent: it says where to begin, and asks for nothing.
- **The button to the latest** is a circle of 2.75rem on `card` with a `control` edge and the arrow down, 0.5rem above the box to write in and in line with its right end. It has no shadow. The count is the one of unread in the list, a pill in `ink`, on the circle's upper edge. The conversation glides to its end, and with reduced motion it is there at once.
- **What needs the person** has one mark everywhere: a dot in `go` before a number in `ink`, in a pill with an `ink` edge. On a chat's row it is on the third line, right after the chip. The control of the drawer in a thread's header has the same dot and edge while something needs the person. Otherwise it is a quiet pill with a `control` edge, and without a number when nothing is open.
- **What the bot owes** has one mark everywhere: a slip of paper, 16px, in `muted`. On a chat's row it stands after the mark of what needs the person, with the words "owes 2" in `label`. There it has no pill, and nowhere a dot or an accent, so the two are never taken for each other. In the header of the chat list it is a chip after search: a pill with a `control` edge, the slip at 20px and the number, in `muted`, and nothing else, so the row stays one line at 390 wide. While its view is open beside the list, the chip has the ground `soft` and a 3px bar in `ink` at its foot, as a selected row has at its left. It is a chip and not a section because the list pushed the threads down, and the count is enough at the top level.
- **Stale is stronger and not alarming.** The mark and its words turn from `muted` to `ink` and bold, and say for how long: "owes 2 · 3 h". On the chip they do the same without the time, and its name says how many. In a list the words are 600 and the age is bold. The card gets a `control` edge with a 3px bar at its left. An `ink` edge is only for what needs the person.
- **A card of what the bot owes** has the slip, a `section-label` with the bot's name, the promise at 600, since when it is open, what it waits on, and Nudge as a quiet pill. After a nudge the pill is at half strength for 10 minutes, with "Nudged just now" beside it. Done and dropped have no box: one line of `hint`, after a check in `done` or a cross in `muted`.
- **A card that says all is done** is calm: the edge of `line`, a check in `done` that is drawn once, the summary, and the list with small checks. What was left out is in `muted`. Archive is a pill and Not yet a quiet link, and neither has the `ink` edge or the accent, because nothing is asked. Archived, the check stays, and the time stands beside the box with a lid, which settles once. After Not yet, or withdrawn, there is no check and no green: the summary turns `muted`.
- **Ready to archive** on a chat's row is a 16px check in `done` with the words in `label` and `muted`, on the third line. It has no pill, dot or number.
- **Another chat among words** is a chip: a pill with a `control` edge on `card`, its emoji or the drawing of a chat at 14px, and the title at 600 in `label`, cut with an ellipsis. Unread, the title is 800 and a 6px dot in `ink` follows. Needs you has the dot in `go` and the words. Archived, the edge is dashed, there is no ground, the emoji is gray, the words are `muted`, and the box with a lid and Archived stand at the end. An unknown one is plain `muted` words. What can be tapped reaches 0.75rem above and below the pill, so it is 2.75rem high.
- **A promise and its worker** are one row of the drawer: the promise, then in `label` the worker's drawing and label, and its last step on a line of its own, so the step is never pushed out by a long label.
- **The menu of a chat** is three dots in `muted`, 2.75rem both ways, at the right end of its row after the time, and last in the thread's header. It is beside the link of the row and not in it, and the highlight of the row goes under it. What it opens is a small `card` with a `control` edge, under the dots or above them where there is no room.
- **The bar for selected lines of a pad** is a `card` under what scrolls. Its first row has how many are selected in `hint` and Done as a quiet link. Under it are six controls of the same width, each a 20px drawing over one word in `label`. One that cannot be used is at 40%. What was just done is said in the place of the count, with Undo beside it, and in a row of its own where nothing is selected.
- **The line that says where lines go** is 3px in `ink` across the outline, from a ring at the level they get to a disc with an arrow up and down at the right. It lies over the text, and what can be taken is 2.75rem high. With the keyboard the focus ring is around the disc, because around the whole it would cross the text.
- **A chat that was just archived** keeps its row for the time to undo: the title, "Going to the archive. Not sent yet." in `muted`, Undo as a pill, and the line that runs out, as under an answer. In the header the same stands under the title.
- **The question before archiving** is a sheet from the bottom on a phone and a small window in the middle elsewhere. Archive anyway has the `ink` edge. The focus is on the other control.
- **Archived** is one mark everywhere: a box with a lid and the word, in `label` and `muted`, in a pill with a `control` edge. It is under the title in the header, before when and by whom, and after the title of a search result, where the title is cut and the mark is not.
- **The view of archived chats** has the frame of Needs you. A row has the icon, the title, the last thing said and when it was archived, and Move back as a pill. On a phone the title may take two lines there. The way to it is a quiet link after the last chat: Archived (12).
- **The quick jump** is a `card` with a `line` edge, 40rem wide and a tenth of the height from the top, so it grows downwards only. On a phone it covers the screen, and its height is what the keyboard leaves. The box to type in is first and the row to the search is last; both stay while what is between them scrolls. Each group has a `section-label`. A row is one line: the chat's icon, the title cut with an ellipsis, the mark for archived, which on a phone is only its box, and the age in `hint` and `muted`. The part that matched is bold and underlined, as in a search result. The row that Enter opens has the ground `soft` and the bar of a selected row, 3px in `ink`.
- **The drawer of open items** has a `section-label` for each group and one line for each item: the drawing, the words cut with an ellipsis, with the short name of a pull request or an issue before them in `label` and `muted`, how a review stands in `label`, and the age at the right edge. An ask has a question in a speech bubble, decisions to confirm two lines that are ticked, and an approval request a shield with a check.
- **The card a row led to** has an `ink` outline for two seconds. It fades, and with reduced motion it is there and then gone.
- **A highlighted row has room around its words.** The highlight of a row in a list reaches 0.75rem past the words on both sides, into the page's edge. The words stay in line with the headings, and the bar of a selected row covers nothing.

## State drawings

One family (`client/src/components/StateIcon.tsx`), 16px, on the 20-unit grid and with the 1.8 stroke of the other icons, in the color of the words.

| State | Drawing | Motion |
| --- | --- | --- |
| Sent | A paper plane | Comes in and settles, once |
| Delivered | A check | Is drawn, once |
| Waiting | An hourglass | Runs out and is turned over, for as long as it lasts |
| Waking | The sun on the horizon | Rises, for as long as it lasts |
| Reading | An eye | Looks along a line, for as long as it lasts |
| Has read | Two checks | The second is drawn, once |
| Idle | A cup | Its steam rises, once |
| Working | A gear | Turns slowly, for as long as it lasts |
| Asleep | Two z's | Drift up three times and stay |
| Not heard from | A signal, struck through | Fades, once |
| A worker runs | A hammer | Taps, for as long as it lasts |
| A worker took no step for a while | The same, fainter | None |
| A worker finished | A flag | Is put up, once |
| A worker failed | A cross in a circle | Is drawn, once |
| A worker was stopped | A square in a circle | None |

- Only `transform` and `opacity` move. Every drawing is whole when nothing moves, which is how reduced motion shows it.
- A state that can last for hours without anything going on comes to rest, so an open page costs nothing.

## Layout

- **Phone (under 760px)**: one column. A thread covers the page and has a way back.
- **In between**: the same, with the drop box and the navigation side by side at the bottom.
- **Desktop (1080px and up)**: the chat list keeps a 27rem column on the left, and the open thread takes the rest.
- **Wide (1280px and up)**: the drawer of open items can stand at the right of the thread, 23rem wide. Under that it is a sheet: from the bottom on a phone, and at the right from 760px.
