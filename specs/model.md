# The model

What the Desk holds and how each thing relates to the others. Where each lives follows decisions [0001](decisions/0001-two-stores.md) and [0002](decisions/0002-the-bot-keeps-structure.md): conversation is the Desk's own store, and tasks, projects, streams and the daily list are records in the bot's repository, which the Desk reads and writes through their [contracts](contracts.md).

Pads, the person's own outline for a day or a calendar event, are in [pads.md](pads.md). How they show here is under [Pads](#pads).

> Built: threads and all of their cards, what needs the person, the bot's records that need them, pads, the calendar's reader and [the front page](#the-front-page). Planned and not built: [the daily list](#the-daily-list), [Snooze](#snooze), [Everything](#everything), [streams](#stream), [projects](#project) and [pinned work](#pinned-work). Each of those sections names the plan that builds it. What is [not planned](#not-planned) is at the end.

## Thread

A conversation between the person and the bot.

- **Chat is the place, and its items are threads.** The tab in the bottom bar and its screen are called Chat. One conversation is a thread, and the list of them is Threads, wherever the page, a notification, the server or the skill names it. Identifiers, addresses, fields and error codes that say `chat` keep their names.
- Started by the person from the drop box or the chat screen, or by the bot, [within limits](#a-thread-the-bot-starts).
- Holds messages in order. A message has an author (the person or the bot), text, any number of attachments, at most one [page](#pages), and optional cards: a link, an [ask](#ask), [decisions to confirm](#decisions-to-confirm), a [step for the person](#your-step), [what the bot owes](#owed), that [all is done](#all-done), a [reference](#references) to a pull request or an issue.
- A bot message may carry **live steps** while the bot works. When the work ends the steps collapse to one line with how long it took and how many steps. The person may **stop** the bot while it works; the stopped message is kept, and can be fixed and sent again.
- **Live steps end by themselves when the work they are part of has.** That is when the bot is no longer working, when it starts other work, or when it posts anything later in the same thread. What was live is then one finished line without a Stop, and is no answer. A step after that begins anew, and a stop given before still holds.
- **Stop holds for the message it answers.** The bot can post nothing more in answer to that message. It can answer the person's next one. The bot learns of the stop when it next posts, so the page says which steps were finished, which one was under way, and whether the bot has seen the stop yet.
- **Stop cannot be walked around by accident.** In a thread where the person has written or answered a card, everything the bot posts names what it answers: a message of theirs, or the message with the card. For 30 minutes after the person stops the bot, a new thread from the bot must name one too, unless they sent the stopped message again. Naming a stopped message is refused, in its own thread and in a new one. Naming a message that was sent again is refused with the id of the newest version.
- **One reply may answer several messages** of the same thread, live steps included. It is one message on the page, and it takes the place of the stage line under each message it answers. If the bot had begun steps for some of them apart, that work ends with the reply. The rules of a stop hold for each message named: when one was stopped or sent again, the post is refused and the refusal says which. Stopping such a reply stops it for all of them, and each can be fixed and sent again, the first one first.
- **A post that names a message with cards is about the answers on it that the bot has read**, and the person can stop it as any other. The stop holds for those answers. One on another card of that message, which the bot had not begun on, can still be answered once it has read it. An answer stays as it was given, so there is nothing to fix and resend: the person writes what they want instead.
- **Enter makes a new line** in the box, on every device. The send button sends, and so do Ctrl+Enter and Cmd+Enter.
- **A new line in a list begins the next item.** In the box, where the cursor is in the text of a Markdown list item, the new line gets the same indent and bullet, the next number, or an empty checkbox. Text after the cursor goes along into the new item. On an item with nothing in it, the same key takes the marker away and ends the list, or moves an indented item one level out first. Inside a fenced block of code, and while an input method is composing, a new line is only that. One undo takes the change back.
- **Tab indents in the box, and never leaves it.** On a line of a Markdown list, with any marker, Tab puts two spaces before the line, and Shift+Tab takes up to two away, or one tab character. When text is selected, every list line in the selection moves and any other line stays. The cursor and the selection stay on the same text, and one undo takes the change back. The items of a numbered list keep their numbers. In a fenced block of code, Tab puts two spaces at the cursor, and Shift+Tab takes up to two from the start of the line. Code lines that are selected move as list lines do. Anywhere else the two keys do nothing. While an input method is composing, they belong to it.
- **Escape leaves the box**, since Tab does not. It leads to the send button. Where Escape closes something on the screen, such as the open thread or the open items beside it, it does that first. A screen reader says both keys with the box.
- **Files can be dropped on a thread, or pasted into its box.** They are attached to the message that is being written there as if they had been picked: with the same limits, and the same words for one that is refused while the others go on. A folder is refused. Nothing is sent by it. While files are dragged over an open thread, the whole of it says that they can be dropped. A thread that is not started yet takes them on the view that starts it, or in the thread list on the box for a new thread. Anywhere else a dropped file does nothing, and it never takes the app away.
- **A tap on an attachment never takes the app away.** What can be shown opens over the thread, in the [viewer](#the-viewer). Anything else is downloaded.
- **Fix and resend** makes a new message from the old one's text and attachments. The old message and its stopped answer stay in the thread, marked as resent, and the bot is asked only the new one.
- The person's message shows its **stage** until its answer begins, as [below](#the-stages-of-a-message).
- **Search** finds messages that hold every word typed, the last one as a beginning. It uses the first 10 different words, and leaves out single letters unless there is nothing else. [Archived](#archived-threads) threads are searched as well. Lines of [pads](#pads) that hold the words come after the messages. To go to a thread by its title there is the [quick jump](#quick-jump).
- Each card is its own thing with its own id, so a kind of card can later carry a recorded outcome. A card of an approval, an ask, decisions to confirm, a step for the person, something the bot [owes](#owed), that [all is done](#all-done), [work](#work), a pull request or an issue only names that thing, and shows how it stands now.
- Has a read mark per person. An answer is unread from the moment it lands, however long ago its first step was seen. Steps alone never make a thread unread.
- **Reading a thread clears its notification.** A device shows at most one for each thread, and takes it away once the thread is read there. One for a thread that was read on another device goes as soon as this device has the Desk open, or the next time the person comes back to it. Those of other threads stay.
- The badge on the app's icon is the number of threads with something unread, and there is none when all is read.
- **A thread with something unread opens at it.** A line labelled New, with the number when there are several, stands above the first unread message, and the thread opens with that line near the top of what is in view. When the line and all after it fit on the screen, or nothing is unread, it opens at the end.
  - What is unread is what was so when the thread was opened. Opening marks it read, and the line stays where it is until the person leaves the thread.
  - Pictures and cards that take their place late do not move the line away. Once the person scrolls, or touches anything in the conversation, the Desk no longer holds it.
  - A link to one message goes to that message instead.
  - **What lands while the app is out of sight stays unread until the person is back.** The line then stands above the first message that landed meanwhile, with how many there are, and the conversation goes to it as when a thread opens, if its end was in view before. Whoever was further up is not moved, and finds the line on the way down. The thread is marked read then, and not before. An app that is in sight without having the focus counts as seen.
- **The latest is one tap away.** While the end of the conversation is more than a screen away, or something new landed below what is in view, a round button floats at its lower right, above the box to write in. It is there at once when a link, a card or a search led far back. It stays until the end is in view, moves nothing when it comes or goes, and never opens the keyboard of a phone.
  - It counts the answers that landed below since the end was last in view, up to 9+. What was unread when the thread was opened counts as well while the line New is still further down. The first tap then goes to that line, and the next to the latest. Without such a line the first tap goes to the latest. The count is of this page only, and changes nothing about what is read.
- **Going to a message or a card moves the conversation and nothing else.** The rest of the app stays where it is in its window, at any height of it.
- Has a **title**, and can have an **icon**, as [below](#the-title-and-the-icon).
- Can be **archived** once the two are done with it, as [below](#archived-threads).
- May carry **links to outside conversations**, such as a team chat thread. A link is a reference. The outside conversation is never copied in.
- A thread with no structure is **unfiled**. It is listed under Threads.

Conversation store. What structure a thread has gained is in the bot's records, which name the thread, as [The bot's records](#the-bots-records) says.

### The title and the icon

What a thread is called, and one emoji that stands for it, so that a person who looks down the list finds the right one.

- **The title** is one line of 1 to 80 characters, without spaces around it, and with nothing hidden in it. An emoji in it does not count as hidden.
- **The icon is exactly one emoji**, or there is none. Flags, skin tones and emoji joined from several are one emoji, as long as Unicode lists the whole of it as one. Words, several emoji and characters that cannot be seen are refused.
- **Each of the two has its own setter**: `auto`, `bot` or `person`. A thread the person starts gets its title from its first sentence, set by nobody: `auto`. The bot names a thread it starts. A thread from before setters were kept is `auto`.
- **What the person set wins.** The bot cannot change a title or an icon that the person set. It is told which of the two the person holds, and nothing of that change is made. "No icon" is a choice like any other: the bot cannot put one there.
- **The person can give either back.** Then what the bot had set shows again, or else the title from the first sentence, or no icon.
- **The bot sets both after the first message of a thread**, and again when its subject has become another. It chooses them to differ from those of the other threads. The skill says how.
- **The person changes both in the thread's header.** The title is edited in its place: Enter saves, Escape cancels, leaving the box saves what was changed, and an empty one gives it back. The icon opens a small picker: a box for one emoji, which any keyboard can fill, a short row of suggestions, "No icon", and, when the person set it, a way to give it back. The suggestions are the icons the person chose for other threads, and then some that no thread in the list has.
- "Set by you" is said only there, while the person is changing it.
- **The icon shows** in the thread list before the title, in what [needs the person](#what-needs-the-person-in-all-threads), in the header, and before the title of a push notification. A thread without one has the plain drawing of a thread in its place, so the titles stay in line.
- **A change is never news.** It shows on every open page by itself. It moves no thread in the list, makes none unread, is never pushed, and is no message in the conversation.
- **It does not reach the bot as an item to answer.** The bot sees it, and who made it, when it next lists the threads.

Conversation store. Neither is [structure](#structure-on-a-thread): a thread with a title of its own is still unfiled.

### Archived threads

A thread that is done with can be put out of the thread list. **Archiving deletes nothing and ends nothing**: every message, card and file stays, and the thread can be opened, searched and written in as before.

- The thread keeps when it was archived, by whom, the person or the bot, and the bot's reason in one line if it gave one. Nothing is hidden in that line, by the same rule as in a title.
- **The person archives a thread** from the menu of its row in the thread list or the menu in its header. It is held for the same time to undo as an answer on a card, and then written. Until then nothing has left the page, so closing it undoes it. Something new in the thread in that time, or a message they send there, calls it off.
- **What is still open is asked about first, once.** When something in the thread needs the person, the bot owes something there, or a worker is at it, the Desk names that and asks: "1 question waits on you and Robin owes 2 here. Archive anyway?" An open pull request or issue, and a step that was put off, are not asked about.
- **What is open stays open.** Archived anyway, its cards still count in what [needs the person](#what-needs-the-person-in-all-threads) and in what the [bot owes](#what-the-bot-owes-in-all-threads), and a row there opens the archived thread at the card. A thing that needs someone does not go away because its thread was filed.
- **Archiving marks the thread read**, so it leaves no number on the badge, and its notification goes as that of any thread that was read.
- **The bot archives a thread too, and only one with nothing open.** The Desk refuses any other and says what is open. The skill says when it may. Where it only thinks that a thread is done, it says so with a [card](#all-done), and the person archives it.

**It comes back by itself when it is evidently not done:**

| It comes back | It stays archived |
| --- | --- |
| A new message from the person | Its title or its icon changes |
| A new message from the bot, its first live step included | A reference in it changes its state |
| An answer on a card in it, also one sent from elsewhere | A worker takes a step, starts or ends |
| A nudge of what the bot owes there | The bot settles or withdraws a card, checks a step, or puts what it owes there without a message |
| The time comes that something the bot owes there [waited for](#scheduled) | The bot gives what it owes there a time, or another |
| | A [thread the bot starts](#a-thread-the-bot-starts) grows out of it, and the line that says so is put there |
| | It is opened, read, or found by a search |
| | An answer the bot had begun is stopped, or takes another step. It comes back when that answer lands |

- Then it is in the thread list as any other, on top, and what the bot wrote is unread and pushed as always.
- **The person or the bot can also move it back.** That changes nothing else, so the thread takes its old place in the list, by when something last happened in it.
- **Archiving and moving back are quiet**: neither is a message, makes anything unread or is pushed. Each shows on every open page by itself.

**The view of archived threads** is a screen of its own. A quiet link at the foot of the thread list leads to it and says how many there are, and is not there when there are none.

- It lists them as the thread list does, with the icon, the title and the last thing said, and when each was archived and by whom. The one archived last is first. Older ones are loaded as in the thread list.
- Each has Move back. A row opens the thread, and Back returns to the view as it was left.
- **An open archived thread says so in its header**, with when, by whom, the reason, and Move back. The box to write in works, and what is sent there brings it back.

**Search covers archived threads**, and says Archived on each result from one. A filter, Include archived, is on each time the search is opened, and can be turned off. Opening a result brings nothing back.

Conversation store. It is no [structure](#structure-on-a-thread), and leaves no line in the conversation.

### A thread the bot starts

**The bot may start a thread.** Only for a new topic that needs the person, or a report the person asked for that has no thread of its own. Never for small talk, and never to continue something that already has a thread.

- **It has a title, and it opens with substance**: a card, which is an [ask](#ask), [decisions](#decisions-to-confirm), a [step](#your-step) or an [approval request](#approval), or a short report. A thread of the bot's with no first message cannot exist. A live step is not one, because it says nothing yet. When the first message is refused, there is no thread either.
- **It is marked as started by the bot**, in the thread list and in its header, for as long as it exists. The header says "Started by Robin". The row has a small drawing, with these words for a screen reader and under a pointer, so it stays as high as the others. The mark is quiet, is no number and asks for nothing. Renaming the thread or writing in it does not change who started it.
- **One thread for each topic.** The bot gives a short key for the topic with every thread it starts. Where an open thread has that key already, the bot gets that thread in place of a new one, and nothing is posted. Open means not [archived](#archived-threads). So the key of an archived thread is free again. When that thread comes back, both have the key, and the bot gets the one that was started last.
- **When it grew out of another thread, it says so.** Its header has a [chip](#links-to-other-threads) that leads back to the thread it came from, at the message when the bot named one. A thread with which the bot answers a message of another thread grew out of that one, also when the bot does not say it.
- **The thread it came from has one line too**: "Robin started a thread", with a chip that leads to it. The line stands under the message it grew out of, or under the latest one when the bot named none. It is never news: it moves no thread, makes none unread, is not pushed and brings nothing back from the archive.
- **It arrives like any new message from the bot**: unread, on top of the list, with the usual notification. It never takes the focus or leads the app away from what is open.
- **There is a limit**: at most 6 threads started by the bot in any 24 hours, unless the deployment says otherwise. Past it the bot is refused, and told the limit and when it can start the next one. Archived ones count as well, so a loop that has run away cannot flood the list.
- The rules of a [stop](#thread) hold: a thread cannot grow out of a message the person stopped.
- The person can archive it like any thread. Nothing else about threads changes.

Conversation store. A thread from before this was kept counts as started by whoever wrote its first message, and has no key.

### The viewer

What a tap on an attachment or a page opens, over the thread. What it shows depends on the kind.

| Kind | It shows |
| --- | --- |
| A picture | The picture, fitted to the screen. A tap on it zooms in on that spot, and a tap again goes back. When the message has several, there are controls for the one before and after, and the arrow keys do the same. |
| An HTML file | The file as a web page, in a frame that fills the viewer. |
| A page | Its `index.html`, the same way. Links between its own files work inside the frame. |
| A text file up to 1 MB, Markdown included | The words, to be read. Markdown is drawn in full, as [below](#markdown). A long file shows its beginning at once and the rest follows. |

- Anything else, SVG included, is a download, and so is a longer text file.
- **It closes** with its close control, with Escape, with the phone's Back button or gesture, and with a tap beside what it shows. Closing leads back to the thread as it was. Keys pressed inside a framed page belong to that page, so Escape closes the viewer only when the page is not in use.
- What is open is in the address, so a reload keeps it open.
- **A web page can also be opened in a new tab.** From the installed app that leaves the app's window alone.
- A file can be downloaded from the viewer as well. A page cannot.
- **Nothing white is painted in the dark.** The viewer has the color of the page until what it shows is there.

### Pages

A page is a folder of files the bot made to be looked at: an `index.html` with its styles, scripts and pictures. It is for what one HTML file cannot hold.

- The bot posts it on a message, one to a message. It shows there as a card with its title, how many files it has and how large it is.
- The title is the one the bot gives, or the `<title>` of its `index.html`, or the folder's name.
- **A page is whole or it is not there**, and it never changes. A new version is a new page on a new message.
- Limits: 500 files, 50 MB in all, 25 MB for one file. A folder with a link in it is refused.
- **A page can run scripts and can reach nothing.** It loads only its own files. It cannot read the Desk, act on it, or call out, so what it shows has to be in the folder. [architecture.md](architecture.md#views) says how.
- An HTML file attached by itself is shown the same way, as a page of one file.

Conversation store.

### Markdown

What the person and the bot write, and a Markdown attachment, are drawn the same way.

- **All of CommonMark, with tables, task lists, strikethrough and bare web addresses**: headings, paragraphs, lists in lists, quotes, code, rules, links and emphasis.
- **A message stays compact.** Its headings are no larger than its words, and weight alone sets them apart. A line break the writer typed is kept. In a file it is a space, as the format says, because files are often wrapped at a fixed width.
- **What is too wide scrolls in its own place.** A table or a block of code never widens the page. A long word or address wraps.
- **It is only ever words.** HTML is shown as typed. A link leads to a web page or a mail address and opens apart from the Desk; any other link stays as typed, with its address in sight. That includes an address relative to the file, which leads nowhere here.
- **A picture in it is a link to the picture**, under the picture's own description, and is never loaded.

### Code

Code is shown as code wherever somebody wrote it, and can be copied from there.

- **What is between two backticks in one line is code**, in a message, in every text of every card, in the steps of the bot's work, in a note and in an annotation of an event. Outside a message and a file that is the only mark with a meaning: everything else of Markdown stays as typed.
- **It is only ever words.** A link, HTML or the name of a thread in code stays as typed.
- **It is copied with one control**, the same everywhere, also on a block of code in a message. It comes up where the mouse points at the code and where a keyboard reaches it. A finger taps the code itself. What is copied is exactly what is between the backticks.
- The control says "Copied" for a moment. Where the browser does not let the page copy, the code is selected and the control says so.
- It lies over the words and never moves them.
- **Where a text is itself a link, a button or the name of a box to tick, the code has no control**, since none of those can hold one. So it is with titles in lists.
- A backtick without its pair is shown as typed. In what the bot writes for a card it is refused, with the reason. What is copied from a record or reported by the bot's harness is not, and neither is anything the person writes.
- Not read for code: what is found in a search, with its marked words, the lines of a [pad](pads.md), where a backtick is one, and what is no part of the page, such as a notification.

### References

A pull request or an issue at GitHub that the person or the bot names by its address, in any message. Nobody has to do more than write the address.

- **The address is shown short**, and still leads where it was written to lead: `TRAIL PR#12` for a pull request and `TRAIL#12` for an issue. `TRAIL` is the tag the deployment gave that repository. Without one it is `example/trail PR#12`.
- A link with words of its own keeps them. An address in code is left as it is.
- An address of a part of it, such as a comment or the changed files, names the same item and still leads to that part.
- **A small drawing before it says how the item stands**, by its shape and its color, and in words for a screen reader.

  | | Open | Ended |
  | --- | --- | --- |
  | Pull request | Open, draft | Merged, closed without merging |
  | Issue | Open | Closed as done, closed as not planned |

  Where the Desk cannot know, because it was given no way to read GitHub or the item is not there for it, the drawing says so. The rest works all the same.
- A pull request that is open has a mark for its checks when they are known: passing, failing or pending.
- **One that has conflicts says so**, before its checks. In the small drawing a warning sign stands in the place of the checks, because nothing can be merged before the conflicts are gone. While GitHub does not say whether there are any, nothing is said of it.
- **Its card lists the checks while one of them runs or waits, or did not succeed**, one line for each: how it stands and its name, which leads to its page. On a touch screen the lines are as close together, so the whole list is one link to the checks of the pull request at GitHub. What failed or was cancelled comes first, then what runs, what waits and what passed. After eight it says how many more there are. Once all have passed there is no list, because the line above says so.
- **Each item has one thin card in a thread**, under the first message that names it. It has the item's title, how it stands, whether it has conflicts, its checks and how its review stands, as far as they are known. Every later mention is a link only. Once the item has ended, its card is one quiet line.
- A message can have 20 such cards at most. The items after those are links without a state.
- **A [worker](#work) that opened or named one has the same card under its own**, without the button that merges.
- **How an item stands is the same wherever it is named**, and changes on the open page by itself. The Desk keeps it in [one place](architecture.md#reading-github), which everything that learns of a change writes to and every card, link and list reads. So a merge from one card shows on all others at once.
- **A pull request can be merged from its card under a message**, by [the same rules as from a step](#merging-it-from-the-card). Its merge answers nothing: a step that leads to the same pull request says that it was merged, and waits for the person as before. A link in a sentence has no button, and an issue never has one.
- **A mention opens its details**, a card's as well as a link's: the title, how it stands, who opened it and when, when it last changed, its branches, its labels, how many files and lines it changes, each check with its result, the description and the way to GitHub.
  - With a mouse they open beside the mention when it rests there for a moment, and go when it moves away from both. With a keyboard they open when the focus rests on it. Tab goes through them and on, and Escape closes them and leads back.
  - A finger opens them from a control on the card, or by holding a mention. They come from the bottom of the page, and a tap beside them closes them.
  - **They are only to be read.** Nothing in them changes anything, and there is no button to merge. The description can be anybody's words. It is drawn as [a file is](#markdown): no picture is loaded, HTML is shown as typed, and a link leads away from the Desk. A long one is shown in part, and the rest on a tap.
  - They are asked for when they are opened, and what was read within a minute is used again. When GitHub cannot be asked, what is known is shown and the reason is said.
- **A [step for the person](#your-step) that leads to a pull request shows it too**, with the same card and the same short links. Those are a part of the step: the thread's own card of the item still comes with the first message whose text names it.
- **It is never news.** A change of an item moves no thread in the list, makes none unread and is never pushed.
- A pull request card the bot posts is this same card. What the bot said of it shows only while the Desk does not know better. One that is not at GitHub is a link card.

Conversation store.

### Links to other threads

Another thread of this Desk, named in words. It leads there, so nobody has to look for a thread by what it was called.

- **It is written `thread:<id>`**, or `thread:<id>#<message>` for one message in that thread. That is the way a [record](#a-record-and-its-thread) is named too. In code it stays as typed.
- **The address of a thread on this Desk is the same**, when it stands by itself. So the person can paste one. With words of its own it stays a link with those words.
- **It is shown as a chip** with the icon and the title that the thread has now. A rename shows by itself. A title that is unread is heavier and has a dot. Where something in the thread needs the person, the chip says Needs you, with the dot that means this everywhere.
- **A thread that is [archived](#archived-threads) is shown muted**, with a dashed edge and the word Archived.
- **A tap opens the thread**, at the message when there is one, which is marked for a moment as where a row of the [drawer](#the-drawer) leads. An archived thread stays archived. When the message is not in that thread, the thread opens as any other.
- **One that is not there is the words "unknown thread"**, and leads nowhere. The bot is told when it posts one, and the post stands.
- It works in a message, and in what the bot writes on an [ask](#ask), [decisions](#decisions-to-confirm), a [step](#your-step), what it [owes](#owed) and a card that says [all is done](#all-done). On an [approval request](#approval) it stays as typed, because there every character is shown as it is. A card says to a screen reader, and on a control such as an option, the title in place of the chip.
- **Where there can be no link, it is the title in quotes**: in the thread list, in a list of what is open, in a search result and in a notification.
- It is never news. What it says of another thread changes in place.

Conversation store. Only the words are kept.

### The stages of a message

One quiet line under the person's own message says how far it has come.

| Stage | It means | The line says |
| --- | --- | --- |
| `sent` | The server has stored it. | Sent |
| `delivered` | The bot's side has picked it up. No model is involved. | Delivered |
| `waiting` | It was delivered while the bot was busy with other work or asleep. | Waiting: the bot is working on something else, with the bot's own words for what when it gave any. Or: Waking the bot |
| `reading` | The bot's check has reported it to the session. | The bot is reading this |
| `read` | The work in which the bot read it has ended, and the bot has posted nothing about it. | The bot has read this |

- **Each thing the line can say has its own small drawing** beside the words: sent, delivered, waiting, waking, reading, has read, and not heard from. What is still going on moves gently for as long as it lasts. What has been reached plays once and rests. The words alone carry the meaning, for a screen reader and with reduced motion.
- **Reading always comes to an end.** It ends with the first step or post in answer, or else with the work in which the bot read it: when the bot is no longer working, or starts other work, as live steps do. What was read stays so, whatever the bot works on later, and its drawing is at rest. An answer that comes after that still takes the place of the line.
- **Stages only move forward**, and each keeps the time it was reached. A stage can be skipped. A reload shows the current one.
- When the bot's first step or its answer arrives, the line goes away. The live steps, the answer or the stop say the rest.
- **Waiting is a fact about the message. Why it waits follows from what the bot is doing now**, so the words change while the stage stays. When the other work has ended, or work began after the message was sent, the bot gets to this next. When the bot has gone quiet, the line says since when.
- A message from before stages were kept shows no line.
- **An answer on a card has the same stages**, on an approval request, on an [ask](#ask), on [decisions](#decisions-to-confirm) and on a [step for the person](#your-step), and so do a Not yet on a card that says [all is done](#all-done) and a nudge of what the bot [owes](#owed). It is something the person sent, so once the time to undo it has passed and it is written, its card shows the same line, with the same words and drawings. The line goes away when the bot's first step or post in answer to it arrives. Until then a claim of what was approved shows on the card beside it.
  - Each answer has its own. Of several cards on one message, answered one after another, each says where its own answer is.
  - A no has them as well, because the bot is told of it.
  - Withdrawing a yes has none. The bot has nothing to do about it: its next claim says no.
  - An answer from before this was kept shows no line.
- A stage changing does not move the thread in the list and does not make it unread.
- **The thread list shows the same drawing on the row of a thread with messages in progress**, so a glance down the list says where each one is. It changes as the line in the thread does, and its words are there for a screen reader and under a pointer.
  - In progress are the person's messages after the last one the bot began to answer. Once the newest one has steps, an answer or a stop, the row shows no stage.
  - An answer on a card counts as a message here, sent when it was given and not when the card was posted.
  - Of several, the row shows the stage furthest behind, and its words say how many: 2 messages waiting, or 1 of 2 messages waiting.

## What the bot is doing

One line at the top of the Desk, whatever is open under it, says what the bot is doing and since when.

- The states are `idle`, `working` and `asleep`. With `working`, the bot may give a few plain words for what it is working on. They last until that work ends, and a new cycle of the loop starts without any.
- **The Desk fills in words only about the Desk.** When a check brings something new the person wrote, the words are that thread's title, as in: Reading “Hut trip in May”. When it brings nothing new from the Desk, there are no words. That the bot is working is said, and what on is not: other threads and mail never show here unless the bot says so itself.
- Each state has its own drawing, as the stages do. A bot that has not been heard from has one too.
- **It goes stale honestly.** A state is believed for 30 minutes after the bot was last heard from when it is working, and for 60 when it is idle or asleep. After that the line says only that the bot has not been heard from, and since when. A post counts as hearing from the bot.
- Before the bot's loop has ever reported, the line says so.
- Only the bot writes its own state and the stages after `sent`.

Conversation store. Neither is something the bot must act on.

## Work

A worker the bot started for a thread: a builder, a reviewer, a researcher. Its status is **mechanical**. The bot's harness reports it, and the bot's model writes only the label, when it attaches the worker, and the outcome.

- **The card follows the worker's real state, from its start to its last end, and the bot announces a worker once.** That it waits, goes on, gets more to do and ends comes from the harness.
- It has a label in one line, an optional kind in one word, and a key from the harness that names one open work at a time. It can have a link, always `https`, such as a preview of what it made.
- Its state is `running`, `waiting`, `finished`, `failed` or `stopped`. The first two are **open**.
- It keeps when it started, when it was last heard from, how many steps it took, and **only the last step**: a tool and a short target. There is no history of steps.
- **Its card is in the conversation where the work began**: under the person's message it is for, or under the latest message when the bot named none. It is a card like the others. A card on the person's message is the bot's all the same.
- The card says, while the work is open: how it stands, since when, how many steps, the last one and how long ago. When it has ended, it is one line with how long it took, and what came of it. The times move on without a reload.
- **A pause is not the end.** A worker that stopped while something it started itself goes on, such as a long test run, waits. The card says that it waits on its own work, and on what. It runs again when that wakes it.
- **It has finished when it handed back its final report**, or stopped with nothing of its own under way, or when the bot says so. One that was stopped or died is stopped, and never finished.
- **More work opens the same card again**, where it is, with its steps, its link and what it is for. The card then says when it was given more work. The bot can open one by hand as well, by announcing the worker again in that thread.
- **What comes late changes nothing.** An end from before the worker was given more work does not close its card.
- **Silence is shown and not judged.** Work that runs and took no step for 10 minutes says so, in a quieter style. It may be in one long step.
- **Nothing ends by a guess, with two exceptions.** Work that the harness no longer has is stopped, and so is work not heard from for 24 hours. The outcome says which. A sign of life undoes either.
- **The bot's word about the end wins.** When the harness says that a worker has finished and the bot says it failed and why, the card says what the bot said, in whatever order the two came, until the worker is resumed.
- **The pull requests and issues of a worker are on its card, and nobody has to name them.** Each has under it the same [card](#references) as one a message names, and follows how it stands, in the order they were found. They come by themselves from what the worker reports, and from the branch it works on. The bot can also put one there, and take one off, which then stays off.
  - They count as named in the thread. In the [drawer](#the-drawer) an item is there once, whoever names it: its row leads to the card of the message, or else to the worker's. Both cards may stay where they are.
  - A worker has 10 at most.
  - **What a worker reports only ever becomes a card.** Nothing is done with it, and nothing is merged because of it.
- **It can say what it is for**: "For:" and what the bot [owes](#the-workers-of-what-is-owed), for each thing it is linked to, which leads to that card.
- A row of the thread list shows a small drawing while work is open in that thread, and how many when there are several. What has ended shows nothing there.
- **It is never news.** Work moves no thread in the list, makes none unread and is never pushed. The bot says in the thread when there is something to read.
- Work cannot be attached to a message the person stopped. Work that was under way then goes on and its card says so, because the stop holds for what the bot posts.
- **A step can show a path or a command, and never more.** What sends it must cut it down first, as [architecture.md](architecture.md#work) says.

Conversation store.

## What is open in a thread

Some cards still need the person, or still go on. Each kind says for itself when it is open, and the server answers for a whole thread, by kind, with since when each has been open. An item with two cards is there once. The view of what needs the person in [all threads](#what-needs-the-person-in-all-threads) asks by the same rules, and so does the [path](#the-path) of the front page.

| Card | Open | Since | Group |
| --- | --- | --- | --- |
| Ask | Until it is answered, or the bot withdraws it | It was asked | Needs you |
| [Decisions to confirm](#decisions-to-confirm) | Until they are answered, or the bot withdraws them | They were put | Needs you |
| [Your step](#your-step) | Until the person answers, and again when a check finds it not done or the day they put it off to begins. Not once the bot withdraws it, or the [record](#a-card-that-is-a-records-face) it is the face of closes | It was asked, or came back | Needs you |
| Approval request | Until it is answered, or can no longer be | It was asked | Needs you |
| [Owed](#owed) | Until the bot settles or drops it. Not before the time it [waits for](#scheduled) | It was promised, or woke | In flight |
| Work | While it is running or waiting | It started | In flight |
| Pull request, issue | While it is open. Not when its state is not known | It was opened at GitHub, or else was named here | In flight |
| [All done](#all-done) | Never. It is an offer, and is in no group, no number and no list of what is open | | |
| Link, and the line that the bot [started a thread](#a-thread-the-bot-starts) | Never | | |

A request still counts while approvals are off on the Desk. Its card says why it cannot be answered.

**An answer that is written ends it**, however far the answer has come with the bot. Only a step can need the person again after that. Until the time to undo it has passed, nothing is written and the card is still open. How far the answer has come is said by the [stage line](#the-stages-of-a-message) on the card.

### The drawer

Each thread has a drawer of what is open in it.

- **Two groups, in this order: Needs you, then In flight.** In each, the kinds are in the order of the table, pull requests before issues, and the oldest of a kind is first. Decisions to confirm are among the asks. A group with nothing in it is not shown. A drawer with nothing in it says that nothing is open in this thread.
- **One line for each item**: the drawing of its kind and state, a few words, and its age. A pull request or an issue has its [short name](#references) before its title, such as `TRAIL PR#12`. The name is never cut, and the title is. A pull request also shows its checks and how its review stands, as its card does.
- **What the bot owes and the workers at it are one row**, while they are at it: the promise, and under it each [linked](#the-workers-of-what-is-owed) worker's label with its last step, as it happens. Where two promises have one worker, it is under both. The worker has no row of its own then, and the number on the control counts rows.
- **A row leads to its card.** The conversation scrolls to the card and marks it for a moment, and loads earlier messages when the card is among them. Nothing is answered in the drawer, because there the person would not see all of what they answer.
- **It opens from the thread's header**, by a control with the number of open items. The control is stronger while something needs the person.
- **On a wide screen it stands beside the conversation** and can stay open there, also in the next thread and after a reload. Each device remembers that for itself. Its control, its close control and Escape close it. It is no step of the history, so Back does what it does without it.
- **On top of it are the records that are [linked to the thread](#a-record-and-its-thread)**, in quiet lines. They are no open items, so the number on the control does not count them.
- **On any other screen it comes over the conversation**, on a phone from the bottom. It is in the address, so Back closes it, and so do Escape, its close control, a tap beside it and a tap on a row.
- **It follows the feed.** What was answered, merged or has ended leaves it without a reload. By the page's own clock, a request whose time has passed leaves it too, and a step that was put off comes back.

### What needs the person, in the thread list

The row of a thread shows how many of its items need the person: asks, decisions to confirm, steps for the person and approval requests together. At zero it shows nothing. What is in flight does not count here. The number comes with the list and changes with it. An [archived](#archived-threads) thread has no row, so what is open in it shows only in the views of all threads.

The drawing of a stage on the same row is about what the person has sent, and this number about what they have not answered yet. So when one of two asks is answered, the number falls to 1 as the drawing appears.

### The header of the thread list

The day and the name of the screen, and beside them New thread, search and what the bot [owes](#owed). The day is never cut off. Where the header is too narrow for all of it, the button reads New, and is still called New thread for a screen reader. Where that is not enough, the day wraps.

### What the bot owes, in the thread list

The row of a thread also shows how much the bot [owes](#owed) there: a slip of paper and "owes 2". When the oldest has gone stale it says for how long, "owes 2 · 3 h", and is stronger. **It is never added to the number of what needs the person**, and has another drawing and no color of its own, because nothing is asked of them.

### Ready to archive, in the thread list

The row of a thread where a card says that [all is done](#all-done) has a quiet mark with the words Ready to archive, for as long as that card stands. So the person can go down the list and archive what is finished from the menu of each row, without opening it. The mark is no number, is added to none, and asks for nothing. While something in the thread needs the person, the row says that instead.

### What needs the person, in all threads

What needs the person in all of their threads is one list. The [path](#the-path) of the front page is that list, and a view of its own has all of it in groups, under **Needs you**. After the cards come the [records](#records-without-a-card) that need them and have no card.

- **Each item is one line**, cards before records: the drawing of its kind, a few words, the icon and the title of its thread, and its age. What can end says how long it has left instead. The view says so when nothing needs the person.
- **What presses most comes first**, by one rule:
  1. What ends within 24 hours, the first to end on top.
  2. What ends later, in the same order. Only an approval request can end.
  3. Asks and decisions to confirm, the oldest first.
  4. Steps for the person, the oldest first. One that came back goes before one that is new: a check found it not done, or the day it was put off to has begun.
  5. Any other kind, the oldest first.
- **A row leads to its card** in its thread, as a row of the drawer does. No card is answered in the view. Only a record without one can be marked as done there. The front page alone may take [one action in place](#answering-in-place). Back returns to the view as the person left it.
- **Its number is the cards and the records without a card.** The cards are as many as the rows of the thread list count together, with those of threads that are too old to be loaded in the list or are archived. A kind of card that says that it is open and needs the person is in both. No row of the list counts a record, also when it is [linked](#a-record-and-its-thread) to that thread.
- It follows the feed. A request whose time has passed leaves it by the page's own clock, and moves up by it as its end comes near. A step that was put off is not in it until its day begins, and then comes back the same way.

### What the bot owes, in all threads

In the header of the thread list, after New thread and search, is one chip with how much the bot [owes](#owed) the person in all of their threads: a slip of paper and the number. It leads to a view of its own with all of it, under the bot's own name: "Robin owes".

- **Only the number is at the top level.** A list there pushed the threads down, and the count is enough: what is owed in a thread is read on its row and in it.
- **The chip is there only while something is owed or scheduled.** Otherwise nothing takes its place.
- It is stronger while anything in it is stale. What it is called says how many: "Robin owes 7, 2 past two hours".
- Where the view is beside the list, the chip shows that it is open.
- The view works as that of what needs the person does: a row leads to its card, and Back returns to the view as it was left.
- **A row shows whether a worker is at it**, when one is [linked](#the-workers-of-what-is-owed): "1 builder running", "2 running", or "builder finished" once none is. Running goes before waiting, and that before what has ended, of which the one that ended last is named. It is a control of its own beside the title of the thread, and leads to that worker's card: of several that run, the one that started first. The rest of the row leads to the card of what is owed. Whether a worker that runs has gone silent is said on its card and not here.
- What is owed in an [archived](#archived-threads) thread is among it, and counts on the chip. What leads there opens the thread and leaves it archived.
- **The oldest is first**, since that is the one most likely to be forgotten. What is stale is in a group of its own, on top.
- **What is [scheduled](#scheduled) has a section of its own**, "Scheduled", below all that is owed now. The next to wake is first, and each says when that is, as in "Mon, Jan 4, 8:00 am". A row leads to its card. None of it is in a number. While nothing else is owed the chip stays, without a number, because it is the way there.
- Nothing that needs the person is in it, and nothing of it is in what needs the person.
- The [front page](#done-today) says the same number in one quiet line, which leads to this view. The chip moves to [Everything](#everything) once that is built.
- Both follow the feed, and what has become stale is shown so by the page's own clock.

## Structure on a thread

> Planned, not built. Plans: [`streams`](../plans/streams.md) and [`projects`](../plans/projects.md).

There are two kinds of structure, on two levels. A [stream](#stream) never ends. A [project](#project) ends, and lives in one stream at most. A thread gains structure by one step, which can be undone:

| Step | Effect |
| --- | --- |
| Put it in a project | It belongs to that project, and through it to the project's stream, where that has one. |
| File it straight under a stream | It is upkeep of that stream, and belongs to no project. |

- **A thread has one home at most**: a project, or a stream, or none. Without one it is unfiled, and is listed under Threads.
- **The person or the bot takes a step.** The person takes it in the thread's header. The bot takes it by writing the record.
- **A step is written at once**, to a record in the bot's repository, as [The bot's records](#the-bots-records) says. A step the person takes is theirs to write, and waits for nothing.
- **Every step leaves one line in the conversation** saying what changed. The line is the Desk's own and is no message.
- No step loses the conversation, and none is news: nothing is pushed and nothing becomes unread.

## Stream

> Planned, not built. Plan: [`streams`](../plans/streams.md).

A standing part of the person's life or work. It is one record in the bot's repository, by the [stream contract](contracts.md#stream).

- **It never ends.** It is tended, not finished. It has no done-when and no state.
- **It holds projects, and upkeep**: the threads, tasks and notes that belong straight to it and to no project.
- It can carry a **summary line** that the bot keeps current, with when it last did.
- **A new one is made on the person's word**, and the test question is asked first: would it still exist after everything open in it closed? Where the answer is no, it is a project, and gets a done-when instead.
- **A stream's page lists its projects and its loose upkeep.**
- Streams are the channels of the chat screen and the rows of [Everything](#everything).

## Project

> Planned, not built. Plan: [`projects`](../plans/projects.md).

A piece of work that ends. It is one record in the bot's repository, by the [project contract](contracts.md#project).

- **It lives in one stream at most.** One without a stream is allowed, and is in a group of its own, No stream, wherever projects are grouped by stream.
- **The bot may suggest a stream** where several projects without one gather around one thing. Nothing of it is automatic.
- **It has a done-when**: one checkable sentence.
- **It has a state: moving, waiting or finished.** It is a stored field, which the bot keeps true to how the work stands. Finished requires evidence: what settled it and where to see it.
- **Threads, tasks and notes belong to it.** Many threads can point at one project, and a thread points at one at most. The header of such a thread names the project and shows its done-when.
- **A new one is made from a thread**, by the person in its header or by the bot: its name, its done-when and, if it has one, its stream. The thread then belongs to it.
- **It is finished from the card that says [all is done](#all-done).** In a thread of a project the bot can say on that card that the project is done, with the evidence, and the Desk refuses that without it. When the person archives the thread from the card, the Desk writes the project as finished with that evidence, in the same act. So nothing is closed twice.
- A card that says all is done without that is about its thread alone, and the project goes on.
- A Not yet on the card leaves the project as it was.
- **Whose move it is** is computed and never stored, from how its threads [stand](#how-a-thread-stands): the first of Needs you, the bot's move and waiting outside that holds for any of them. A project with a thread that stands as Needs you is **your move**. The front page can say so of the current item's project.
- **It can name the same project in another system**, with a link. The Desk shows the link and never reads that system, as its contract says.

## Ask

A question from the bot, or from another bot through an extension, that needs the person.

- Lives in a thread as a card: why it is asked now, what it blocks, numbered options with what each leads to, a recommended option, room for the person's own words, and what happens if nothing is said.
- It has no options, or two to nine. The person chooses one, or several where the ask allows it, or writes their own words, or both.
- **Where several can be chosen, none of them is an answer only when the bot allows that.** Then the control says so: Answer: none of these. Otherwise it cannot be pressed with nothing chosen and no words, and the card says what it waits for.
- Answering shows a confirmation with undo, for as long as an approval does, then applies. An ask is answered once. Its card then says how far the answer has come, as an approval's does.
- **Several asks in one message are several cards**, and each is answered by itself.
- **It is open until it is answered or the bot withdraws it.** Writing in the thread does not answer it. When the person settled it in a message, the bot withdraws it, and can say why in one line, which the card shows.
- **An answer is never an approval.** It says what the person prefers and allows nothing by itself, however it is worded. The card says so.
- The answer is a record of its own: the chosen numbers, the words, who and when. It reaches the bot as a check item.
- An open ask makes its project **your move**.

Conversation store.

## Decisions to confirm

Choices the bot has already made, or proposes, and wants confirmed. They are on one card, and one tap confirms them all.

**What the card holds.**

- A title, why they are to be confirmed now, what waits on it, and what the bot does as long as nothing is said.
- Two to twelve decisions, numbered from 1. Each is a statement in one line of at most 200 characters that says what is true if it is kept. It can have a detail, and an alternative: what the bot does if the person wants it changed and says no more.
- On a phone a long detail is one line until it is tapped.
- Nothing on it is hidden, and letters that can pass for others are pointed out, by the same rules as on an [approval](architecture.md#approvals).

**The answer.** Each line is kept unless the person flips it to Change.

- **The bot can call Keep something else**, in one or two words of at most 16 characters. It does where "keep" would say the opposite of what the title asks: a card that proposes to drop tasks says Drop. The word is the same for every line, and stands wherever the card says what was accepted, the bot's item included. What is not flipped is always what the bot proposes. Change is always called Change.
- **A change says only that the line was not accepted as it stands.** It is no refusal and has no direction: what the person wrote can be a nuance either way, and their words decide. The bot never takes a yes or a no from the flip itself, and asks when the words do not settle it.

- A flipped line shows the alternative and has room for the person's words. Words are needed where there is no alternative. With both, the words count.
- There is one control to send: Confirm all while nothing is flipped, and then how many are kept and changed. While words are missing it says where, and a tap on it leads there.
- It is held for the same time to undo as an ask's, and then written. It is given once, for all of them.
- After it the card shows what became of each, with the person's words or the alternative, and when. Then it says how far the answer has come, as an ask's does. Someone who thinks again writes in the thread.

**A confirmation is never an approval to act outside the Desk.** It says that a choice stands, and allows nothing by itself, whatever a statement says. The card says so.

- It is open until it is answered or the bot withdraws it, with a reason if it likes. Writing in the thread does not answer it.
- It needs the person as an ask does: it is counted with the asks, is among them wherever they are listed, and is pushed when it arrives.
- It reaches the bot as one check item, whatever was kept or changed.
- It makes its project **your move** while it is open.

Conversation store.

## Your step

A step only the person can take, that the bot waits on: create a token, merge a pull request the bot may not merge, sign in somewhere, make a phone call, run a command as root.

Four kinds of card need the person, and each is for one thing:

- An [ask](#ask) **chooses**: the person says what they prefer.
- [Decisions](#decisions-to-confirm) are **confirmed**: the person says that what the bot chose stands, or what they want instead.
- An [approval](#approval) **permits**: the person lets the bot do something.
- A step **is done by the person**: they do it, and say so.

**What the card holds.**

- The step as an instruction, why it is needed now, and what waits on it.
- How to do it, in up to nine short numbered steps. They are plain text, and can have links to `https` addresses and [code](#code) in them.
- One place to go, as a button that opens it in a new tab and names the host. It is always `https`.
- Up to five texts to copy, each with a label, in a box with a copy button. They are shown as they are and never as HTML.
- When it is due, as a day or a time that something outside sets. It shows its year when that is not the current one.
- **How a pull request stands, where the step leads to one.** The Desk knows it by its address, so the bot says nothing more.
  - When the one place to go is a pull request at GitHub, its [card](#references) is above the button, and follows it. The button stays as it is.
  - A pull request in a numbered step is its short link, with the drawing of how it stands. A link with words of its own keeps them.
  - **When it was merged, the card says so next to the buttons that answer it.** When the step leads to several pull requests, it says how many of them were merged.
  - **A merge made elsewhere does not answer the step.** Only the person's answer, or the bot's check of a Done, changes how a step stands, because there can be more to it than the merge.
  - **The person can [merge it here](#merging-it-from-the-card)**, when they gave the Desk a token for that.
  - One that the Desk cannot read is a plain link, and nothing is said of it. So is an issue.
- Nothing on it is hidden, and letters that can pass for others are pointed out, by the same rules as on an [approval](architecture.md#approvals).

**The answer.** It is held for the same time to undo as an ask's, and then written.

| Answer | It takes | After it |
| --- | --- | --- |
| Done | Words if the person likes, and the one short text the bot asked for, if it did. It can be optional | The card says it is not checked yet. It does not need the person |
| Can't | Words: what is in the way | It is back with the bot, and is over |
| Later | A day after today, at most a year away | It does not need the person until that day begins where they are. Then it comes back by itself. They can answer before that day too, or choose another |

- **Later is to become the one [Snooze](#snooze)**, with the same control, times and shelf. Planned, in [`snooze`](../plans/snooze.md).
- **The bot can ask for one short text with the Done**, such as the path of a file. The card has one field for it, with the bot's label. The bot says which of two it is:
  - **Required**, when it cannot go on without the text. Done then waits for it, and the card says so: "Enter <label> first".
  - **Optional**, when the text only helps. The field says "(optional)" after its label, Done works without it, and the bot is told that nothing was given.
- **A secret never goes on the card**, and the card says so. It goes in a file on the host, and the person gives its path. What looks like a credential by its known beginnings is refused, in that text and in the words, with the reason.
- **Done is the person's word that they did something. It approves nothing.**

**The check.** After a Done the bot looks for itself, and says what it saw.

- When the step is done, the card says so and what was checked.
- When it is not, the card needs the person again. It says what the bot saw, and is answered again.
- When the bot never says, the card stays done and not checked. It does not need the person.

**This is the one card that can be answered more than once.** It keeps every answer and every check, and shows the earlier ones in short, the newest first.

- A message in the thread does not answer it. The bot can withdraw it, with a reason, while it waits for the person or is put off.
- That it comes back moves no thread in the list, makes none unread and is not pushed. It counts again as something that needs the person.
- Several in one message are several cards. Each is answered by itself.
- **It can be the face of a record**, such as a task, as [below](#a-card-that-is-a-records-face). Then an answer is about the record as well.
- A step that needs the person makes its project **your move**.

### Merging it from the card

When the one place a step leads to is a pull request at GitHub, a button right below its card merges it and marks the step as done. The card of a pull request under a message that names it has the same button, and all of this holds there as well, except that no step is answered. **It is the one thing the Desk changes at GitHub, and the server never does it by itself**: each merge is the person's own tap, in their signed-in session, for the one pull request on the card. No command of the bot's leads to it, and no setting lets the bot ask for it.

- **The button is there only when** the person gave a [token to merge with](architecture.md#merging-a-pull-request) for the repository, the pull request is open and no draft, and GitHub says that it can be merged. Without the token nothing is said of merging.
- **The button says what it merges**: "Merge example/trail #12 into main". The repository, the number and the branch are what the Desk read from GitHub, and never what the bot wrote. The commit is named below it. Where there is no button, the line that says why names the same.
- **Only what the person looked at can be merged**: the latest commit and the branch it goes into. What the card first showed them counts as looked at. When either is another one later, the card says so, "New commits since you looked" or "It now goes into main", with the old and the new and a link to what changed. The button comes back once they say that they looked. A reload, another device or a change while the card is open says it for nobody. When it changes at the moment of the tap, nothing is merged, and the card shows how it stands now.

  | The pull request | The card |
  | --- | --- |
  | Can be merged, and nothing speaks against it | One tap merges it. There is no time to undo, because a merge cannot be taken back, and the card says so |
  | Something speaks against it | The tap asks "Merge it all the same?", names each thing, and takes a second tap. What turns up after that is asked about again |
  | Has conflicts, is held back by the rules of its branch, is behind it, or is a draft | No button, and one line that says why |
  | GitHub is still working it out | No button yet, and a line that says so |
  | Merged already | It says so next to Done, as above |
  | Closed without merging | Its card says so, and there is no button |

- **These speak against a merge**: a check that failed, was cancelled or has not finished; checks that were all skipped; no check at all on this commit, unless the repository [never had one](architecture.md#merging-a-pull-request); a reviewer who asked for changes; and checks or reviews that there may be and the Desk cannot read.
- **It is always a merge commit**, never a squash or a rebase. The Desk never deletes the branch.
- **What was looked at on a step counts for that step, and what was looked at on a message's card for the cards of that pull request.** A card that has not been in sight on the page was not looked at.
- **On a step, the merge is the Done.** The step is done in the same act, with the words "Merged example/trail pull request 12 as abc1234", and the person's own words after them if they typed any. Below them the card keeps what was merged: the repository, the number, the branch, both commits, what it was merged over, and who tapped. The bot gets the item it gets for every Done. A text the bot needs with the Done has to be there first.
- **A tap too many changes nothing.** When the pull request turns out to be merged already, with the commit and into the branch that were shown, the step is done and says that it was merged already.
- When GitHub refuses, the card says why in plain words, with GitHub's own message. When no answer came, it says that it is not known, and the step stays.

Conversation store.

## Owed

Something the bot said it would do in a thread and has not done yet: the bot's own promise, kept as a card until it is kept or given up.

**Why it exists.** A bot ends a message with "Next: I will do this" and is then pulled into other threads. Nothing shows that the thread now waits on the bot, so the promise sits, and the person has to remember it and ask. With a card the person sees that it is open, and **the bot is reminded of it until it is done**. The second is the point of the card. The first is how the person can trust it.

**What the card holds.**

- What the bot will do, in one line of at most 160 characters.
- What it waits on outside the bot, when it does, in a few words: "the builder", "your six answers".
- The [workers](#the-workers-of-what-is-owed) at it, when there are any.
- Nothing on it is hidden, and letters that can pass for others are pointed out, as on a step for the person.

**How it stands.** It is `open`, and then `done` or `dropped`, and that is the end of it.

| State | It takes | The card |
| --- | --- | --- |
| `open` | | Says how long it has been open, and what it waits on, or when it [wakes](#scheduled) |
| `done` | What came of it in one line, or the message that delivered it, or both | One quiet line, which leads to that message |
| `dropped` | The reason, always | One quiet line with the reason |

- **Only the bot changes it.** The person cannot answer it: there is nothing to choose, to permit or to do.
- **It is open and does not need the person.** So it is in flight in the [drawer](#the-drawer), and never in the number or the view of what needs them. What waits on the person is an ask, decisions to confirm, a step or an approval request. A promise that comes after it may name it in what it waits on.
- **One promise is one card.** Several can be on one message.

**It comes with what the bot says.** The bot puts it on the message that makes the promise, and settles it with the message that keeps it. By itself it is no message: put on a thread without words, its card goes under the message it is about, or under the latest one, as a worker's does.

**It is never news.** That one is made, settled or dropped moves no thread in the list, makes none unread and is never pushed. The message that carries it is a message like any other.

**Nudge.** The card has one control for the person, which asks the bot to get on with it.

- It is sent at once. There is nothing to undo, because it changes nothing and allows nothing.
- It reaches the bot as an item, and has the [stages](#the-stages-of-a-message) of an answer on a card, so the person sees that it was read.
- The card says when they did it last. For 10 minutes after that it cannot be pressed again.

**It goes stale.** One that is owed now and has been open for longer than a set time, 2 hours unless the deployment says otherwise, is shown as stale wherever it is: on its card, in the drawer, on the thread's row, on the chip in the header of the thread list and in the view of all threads. Stale is stronger and says for how long, or on the chip how many. It is not an alarm, has no color and notifies nobody.

- **The bot hears of it instead.** Each time that length of time has passed once more, its loop gets one item for the card: still owed, for how long, and where to answer. It goes on until the card is settled or dropped.
- That it waits on something, or that a worker is at it, does not stop this. The bot then looks whether that is still so.

### Scheduled

Some promises are not to be kept before a time: "Run the standings on Monday". Such a card can carry **a time it wakes at**, so that the promise comes back by itself and nobody has to remember the date.

- The bot gives the time with the card or later, and can move it or take it away. It is a moment, said as a day and a time in the Desk's time zone. A day alone means 8:00 am. A time in the past is refused.
- **Until then the card is scheduled, and not owed now.** It is in no number: not on the thread's row, not on the chip, not among what is open in the [drawer](#the-drawer), and it does not keep the thread from being [done](#all-done) or archived. It never goes stale, and the bot is not reminded of it.
- The card says when it wakes, where it says what it waits on. The person can nudge it as any other, and that changes nothing of its time.
- **At that time it wakes, once.** The bot is woken and gets one item that says that its time has come. From then on the card is an ordinary one. It says when it woke, and how long it is open counts from then. It can be given another time, and then wakes again.
- **A time that passed while the Desk was down is not lost**: the card wakes at the next start, and its item says what it would have said.
- **It brings its thread back from the archive**, with a quiet line in the conversation that says why: "Back from the archive: Run the standings is due". The line is the Desk's own and is no message. A card that says that all is done is withdrawn then.
- Settling or dropping the card cancels its time. Archiving the thread does not, nor does a card that says that all is done.
- Waking is no news either: nothing becomes unread and nothing is pushed. What the bot then says is a message like any other.

A card without a time is in no way different from before.

### The workers of what is owed

The bot can link a [worker](#work) to what it owes, so that the person sees which promises someone is at, and gets from one card to the other. A promise can have any number of workers, and a worker can be for several promises.

- **It is a link and nothing follows from it**: a worker that finishes, fails or is stopped never settles, drops or changes what is owed, and only the bot does that.
- Both are in the same thread. Only what is open can be linked. The bot can link them when the worker starts or later, and can take the link away.
- A card that names its worker by the key that the work has is linked to it as soon as both are there.
- **The open card has one quiet line for each worker**: the drawing of how it stands, which moves while it runs as on its own card, its label, and how it stands in words, with the first words of what came of it. The line leads to the worker's card, as a row of the [drawer](#the-drawer) does. A card that is settled stays one line, and the worker's card still says what it was for.
- A link is never news either.

Conversation store.

## All done

The bot's statement that everything a thread set out to do is complete, on a card with the one tap that [archives](#archived-threads) the thread.

**Why it exists.** A thread that is finished looks like one that has gone quiet. The card is the sign that nothing is left, and the person can put the thread away at once.

**What the card holds.**

- What was done, in plain text of at most 400 characters.
- If it helps, a list of up to six things that were done, each one line of at most 140 characters.
- What was left out on purpose, if anything: up to three such lines.
- Nothing on it is hidden, and letters that can pass for others are pointed out, as on a step for the person.

**It can only be true.** The Desk refuses the card while anything is open in the thread, by the same rule as when the [bot archives](#archived-threads) it: something needs the person, the bot owes something there, or a worker is at it. A thread has one such card at a time.

**It is an offer and not a demand.** It does not need the person: it is not under [Needs you](#what-needs-the-person-in-all-threads), not in the [drawer](#the-drawer) and in no count, and nothing reminds of it. The message that carries it is unread and is pushed as any other, and that is all. On the thread's row it is a [quiet mark](#ready-to-archive-in-the-thread-list). A thread is not made to nag, and one that is left where it is does no harm. The card says so.

**The answer.** There are two controls.

| Answer | What happens | After it |
| --- | --- | --- |
| Archive | The thread is archived, with the same time to undo and the same question before it as from its menu | The card says Archived, and when |
| Not yet | A small box opens for what is missing. Words are optional. It is held for the same time to undo as an ask's answer, and then written | The card says Not yet, with the words. The thread stays |

- **In a thread of a [project](#project) the card can also say that the project is done, with the evidence**, and archiving from it then finishes the project, as that section says. Planned, in [`projects`](../plans/projects.md).
- **Archiving the thread in any way answers the card**: on the card, from the row, in the header, or by the bot. Moving the thread back later leaves the card as it was answered.
- It is answered once. After a Not yet the bot can send a new one, once that is done.
- **Neither answer is an approval.**

**It goes stale by itself.** What makes it untrue withdraws it, and the card says: something new came up. That is:

- a message from the person in the thread, or an answer of theirs on another card there;
- a new ask, decisions to confirm, step, approval request or promise, or a worker that starts. A promise that is [scheduled](#scheduled) does so only when it wakes;
- a check that finds a step for the person not done.

A plain message of the bot's does not, and neither does a pull request or an issue that is named. The bot can withdraw it as well, with a reason if it likes. When all is done again, it sends a new one.

A card that was withdrawn or answered with Not yet stays in the conversation in a few quiet lines. That it is withdrawn moves no thread in the list, makes none unread and is not pushed.

Conversation store.

## Approval

The person's recorded answer to actions the bot may not take on its own. It is a kind of ask, with a stricter shape and a lasting record. A request lists actions, and a yes covers exactly those, each once, until the request ends. **Nothing is approved for good**: what needs an approval is the bot's judgment under the person's rules, so a lasting permission belongs in those rules and not in the Desk.

**The request.** The bot stages it in the thread where the work is.

- Each action is one line a person can judge: a verb, a target, and what it changes. "Deploy the site to production." "Send this draft to the client."
- That line is all that says what the action is. It can come with what the action changes and with what will be run or sent, and the card shows nothing else.
- An action may carry a fingerprint of the exact thing to be run or sent. What the card shows always has one, taken by the server. One of something the card does not show, such as a commit, says what it is of, and the card says that it is not what is shown.
- An action without a fingerprint says on the card that it is not tied to an exact version.
- The request says why now, what waits on it, and that nothing happens if it is not answered. It has an end time, the deployment's own when the bot gives none, and the card shows it. It can be 30 days away at most. Any end time on the Desk shows its year when that is not the current one.
- What will be sent or run is one tap away from the card: the draft, the diff, the command. An HTML file is saved from there and not shown as a page, because a page can look different from what is in it.
- Requests once named a `kind` and a `target` for each action. Until the release after the one that took them out, a request that still sends them is accepted, they are ignored and not kept, and the response says so. After that they are refused like any other unknown field.

**The answer.** The person answers on the card: approve all, approve some, or no, with room for their own words.

- The answer shows a confirmation with undo for a few seconds, then is written. Undo gives the choices back as they were.
- Once it is written the card says how far it has come, as the line under a [message](#the-stages-of-a-message) does. The bot needs no other message to go on.
- An action that is not chosen is declined. A card is answered once.
- **A yes that was not used yet can be taken back.** The card of an approved action has a control to withdraw it, until the bot claims it or it ends. It is confirmed with the same time to undo as an answer, and until it is sent the yes still counts.
- **Each request stands alone.** A no to an action takes back nothing that was approved on another card, however alike the two are. Withdrawing is how the person takes back a yes that was not used.
- An approval never grows. Words typed beside it do not widen it, and an action that was not on the card is not approved.

**The record.** One record per request, which the server keeps in [a repository of its own](architecture.md#stores): the thread, each action with its fingerprint, the decision on each, who decided and when, and the end time. Each use is a record of its own that names the approval.

- A decision is written only by the server, on a request that carries the person's identity. The bot's own credential cannot write one.
- An approval is **single-use**. The bot claims it right before it acts, and from then on it is spent, whatever is reported later. The use then gains what was done, when, and how it came out. Doing it again needs a new approval.
- A withdrawal is a record of its own too, and names which. The record of the first answer stays as it was written. A claim of a withdrawn approval is a no with that reason.
- When an action carries a fingerprint, the approval covers only that exact thing. If the draft or the command changes, the approval no longer matches and the bot asks again. A claim that does not say what the exact thing is gets no yes either, nor does one that names an exact thing where the approval has none.
- An approval past its end time is spent, and a request past it can no longer be answered.
- An action that failed has used its approval all the same.
- The card of a single approval shows when the bot started on each action, and then how it came out.

**The claim.** Right before an approved action, the bot claims the approval by its request and action, with the fingerprint where there is one. The Desk takes it and answers yes with the record's id, or answers no with the reason. Of several claims on one approval, one gets a yes. The bot acts only on a yes, and reports the outcome to that claim. It can also look whether an approval stands without taking it, to know whether to ask, and never acts on that.

**Two modes.** A deployment chooses how far its approvals can be relied on. They are off until it does.

| Mode | What it takes | What a yes is |
| --- | --- | --- |
| Plain | One setting. The bot and the Desk may run as the same user | The recorded, convenient way to say yes. The bot is bound to it by its rules. Nothing keeps the bot from answering in the person's place |
| Separate | The server set apart from the bot, and checked ([architecture](architecture.md), *Approvals*) | The person's own. The bot cannot give or change one |

- Everything else here is the same in both: the card, what a yes covers, single use, the end, taking back, the records.
- **The Desk says which one it is** wherever one could be taken for the other. In plain mode the foot of the thread list says so, with one sentence on what it means. Each card has a few quiet words for the mode, with that sentence one tap away. It is not a warning.
- Each answer and use keeps the mode that was in force when it was written, and the card of an answer shows that one.
- A claim and a check say the mode with their answer. A yes is plain when either the answer it stands on or the Desk now is plain. Whoever asks can require `separate`, and then a plain yes is a no that takes nothing.

**Where approvals are off**, the foot of the thread list says so, and so does a card that cannot be answered for it. Why is one tap away in both places.

**What was there before.** The Desk once had standing approvals, which covered a kind of action until they ended. They are not offered any more, and every one that was left was ended when they were taken out, with that as the recorded reason. An action that was approved that way counts as taken back, and its card says why. No record was deleted or written anew: what was decided and each use stay readable in both stores, with the kinds and targets of that time. An earlier yes that a later no had voided stays void.

**Whose move.** A request waiting for an answer makes its project **your move**.

## One list, composed

What the person works down is **one list, composed when it is read**. It is not a third store.

- **Cards stay in the conversation store**, each in its thread and on its message. **Records stay in the bot's repository**: tasks, projects, what is due today.
- The list is composed over both: the open cards that need the person, in all threads, by the rules in [What is open in a thread](#what-is-open-in-a-thread), and the records.
- **A card is never copied into a list of its own.** Each place that shows one reads the same card, so none can be behind another.
- **A card may point at a record.** Then it is that record's face in the thread. The two have one id and are one item in the list, and done on either closes both.

Both halves are built: the cards, and the bot's own records that need the person, as the bot tells the Desk of them. Not built yet is the bot's order over all of it, which is the [daily list](#the-daily-list). Until then the order is the one rule of [what needs the person](#what-needs-the-person-in-all-threads).

### A card that is a record's face

A record of the bot's, such as a task, is named by its **sheet** and its **id**: `tasks` and `renew-the-permit`. A card that is its face carries both, and the record's title and its page where there is one. So far only a [step for the person](#your-step) can be one. The link is the same for every kind of card.

- **A record has one face at a time.** While a card of it is not over, a second one is refused, and the refusal names the first. A step is over when it is checked and done, cannot be done, was withdrawn, or its record closed. One that was put off, or is said done and not checked yet, is not.
- **The card says which record it is**, with the title the record has now, and leads to its page. The step keeps the words the bot asked with.
- **An answer on the card is about the record.** It reaches the bot with the sheet and the id, and the bot changes its record in the same turn: a Done closes it once the bot has looked, a Can't marks it as blocked with the person's words, and a Later moves its next date.
- **When the record closes elsewhere**, because the person did it without the card or said so in another place, the bot tells the Desk. The card then says **Done outside the Desk**, with what the bot said came of it, and can no longer be answered. Where the person had said Done on the card, and the bot had not looked yet, it says done and checked.
- None of this is news: the card changes in place, no thread moves or becomes unread, and nothing is pushed.

### Records without a card

- **The tasks are the bot's own records**, by the [task contract](contracts.md#task), once the deployment has mapped its sheet. The Desk shows each that is open and needs the person, as it is committed. A Done is held on the page for the time to undo, and then [written to the record at once](#the-bots-records), with its note, and the row is gone. **Undo comes before the write and not after it**: until the time is over nothing is written anywhere, so what was undone never was. A task that is done is opened again by the bot, or in the bot's repository. Nothing is sent and nothing waits for the bot.
- **Where a change is not saved with the bot yet**, one line on the front page and on top of the sheet says so, and why, until it is. Where the sheet does not fit the contract, a line says that it is not set up.
- **A deployment that has not mapped its sheet tells of it instead**, for one more release. What follows of a telling, of its age and of a row that was sent is that way.
- **There the bot tells the Desk which of its records need the person**, a whole sheet at a time: for each its id and title, and if there are any when it is due, its page, its rank and [its thread](#a-record-and-its-thread).
- **What the Desk keeps is a mirror and no second store of truth.** It is only what the bot last said, with when it said so. Each telling takes the place of the one before, and nothing in it is changed by hand. The record in the bot's repository is what counts. Only the link to a thread outlives a telling that does not speak of it.
- **A record is in the list once.** One whose card is not over is there as that card, or not at all while the card does not need the person. One that has none is a plain row. An answer that ended its card keeps the record out until the bot has read the answer and told the Desk of the sheet again.
- The plain rows come after all the cards, under a heading for their sheet, such as Tasks. In a sheet, what is due first is on top, then what the bot ranks lower in number, then the oldest. What has no date or no rank comes after what has one.
- **A row has Done, and the way to [its thread](#a-record-and-its-thread) or to start one.** Where the record has a page, the row opens that too. A menu on the row has [Done with a note](#a-note-on-a-done), and on a narrow row also the page and the way to start a thread, which it has no room for. Done is held for the same time to undo as an answer on a card. Then it is sent to the bot, and the row says so, and that the bot has read it once the work in which it did has ended, until the bot tells the Desk of the sheet again. A row that was sent no longer counts as something that needs the person.
- **Done there is the person's report**, as on a step. It approves nothing and closes nothing by itself. If the bot has read it and still names the record, the row can be marked again.
- **How old the telling is, is said.** When it is more than an hour old, the heading says so: as of 3 h ago. Of a sheet that the Desk was never told of there are no rows, and where a card belongs to one, one line says that there is no list of it yet.
- A telling is never news: it pushes nothing and makes nothing unread.

Conversation store, both the link and the mirror.

### A note on a Done

The person can say something with a Done, such as what came of it, without a thread and without waking a worker for it.

- **Done stays one tap.** While it is held, and only then, the row has a quiet Add a note beside Undo. It opens a field of one line in the row, with Save. Nothing waits for the field: the Done is sent when its time is over, also while the person writes.
- **Or the note comes first.** Done with a note, in the menu of the row, opens the same field before anything is marked. What is saved there is held as any Done is, and both are sent together.
- A note has at most 500 characters, and nothing in it is hidden. There is one on a Done. Undo takes back both.
- **A note is never lost.** Saved before the bot has the Done, it is a part of that. Saved after, it follows as a thing of its own. That is so too when the bot has closed the record by then: the row stays while the field is open. When it does not arrive, it stays in the field and the row says so.
- The row shows the note until the bot tells of the sheet again and the row goes. What the bot has read is the Done with its note, so a note that follows makes the row say again that it was sent.
- **The note goes onto the record, as the person's words**: with the Done where the sheet is mapped, and by the bot otherwise. A note makes no thread and is posted nowhere. Like the Done, it approves nothing.
- The Done in the [drawer](#the-drawer) of a thread has all of this as well.

Conversation store.

### A record and its thread

A record can be linked to one thread: the one it came from, or the one it is talked about in. The link can name a message there, such as the one with what the record was made from.

- **The row of a linked record leads to its thread**, at the message when the link names one. The conversation goes there and marks the message for a moment, as a row of the [drawer](#the-drawer) does with a card. The row shows the icon and the title of the thread. An archived thread is opened all the same, and stays archived.
- **The row of a record without a thread has Start a thread.** It opens a new thread that is not there yet, under the record's title, with a first message that the person can change before they send it: "About: Call the hut", and the record beside it. Nothing exists until it is sent, and what was typed is kept while the person looks elsewhere. Then:
  - The thread is there with the record's title, cut where it is too long for a title. It counts as set by the bot, so either of the two can change it.
  - The record is linked to the thread and to that first message at once.
  - The bot gets the message as any other, with the record it was started from. **The link is written onto the bot's own record**: by the Desk where the sheet is mapped and has a field for it, and by the bot otherwise.
  - Where the record left the list meanwhile, or has a thread by then, nothing is sent and the page says so.
  - Where the person stops the bot and sends that first message again, the new one takes its place in the link as well.
- **A card of a record links it too**: to the card's thread and message, when the record has no link yet. While the card is the record's face, the record is shown as that card, as [above](#records-without-a-card).
- **A link lasts until someone says otherwise.** The bot gives one with a telling of the sheet or by itself. A telling that says nothing of a record's thread leaves its link as it is, however it was made, and so does one that leaves the record out for a while. One that says outright that there is no thread takes it away.
- **A link that leads nowhere is not taken.** When the bot names a thread that is not there, or a message that is not in that thread, this one thing is left out and the bot is told. The rest of the telling counts.
- **The thread shows its records**, on top of the drawer: "Task: Call the hut", with when it is due. A record that needs the person and has no card has its Done there too, and it is the same Done as on the row. One that has left the list is not shown.
- **A record named in a message is shown as what it is now.** `tasks:call-the-hut` in the words of a message becomes its title and how it stands: needs you, marked done, on a card, or not in the list. Where the Desk does not know the record, and in code, the words stay as typed. The first message of a thread that was started from a record shows it in the same way.

Conversation store.

## Quick jump

A box to type into that leads to any thread, day or screen, from anywhere on the Desk. It looks at what things are called. [Search](#thread) looks at what was said, and is one step further.

**How it opens**

- **Cmd+K on macOS and iOS, Ctrl+K elsewhere**, on every screen, also while the person is writing in a message or a [pad](#pads), and over the viewer and the search. It types nothing, and what was being written stays as it was. On a Mac, Ctrl+K keeps what it does in a box: it deletes to the end of the line. While a question waits for its answer, such as the one before archiving, the keys do nothing.
- **The button with the lens in the header of the thread list opens it too**, at every width. That is the way in on a phone, where it covers the screen and ends above the keyboard. The last row leads to the search that the button opened before. The key `/` still opens the search itself.
- **Escape, the same keys again, the close button and a press beside it close it**, and the focus is back where it was, at the same place in the text. On Android so does Back.

**What it finds, in this order.** Each group has its name above it and shows five, with a row to show more where there are at least two more. Case, accents, the shape of quotes and dashes, and spaces at either end make no difference.

1. **Threads**: the ones that are not archived and have the typed text in the title as it was typed. The one in which something happened last is first. **So the first row is always the most recent thread that is not archived and has the typed text in its title, whatever else is found.** The thread that is open counts as any other.
2. **Close matches**: other threads that are not archived. First those with every typed word in the title, in any order: as the beginning of a word, or anywhere in one from three letters on. Then those where a typed word is a slip away from a word of the title or from its beginning: one letter wrong, missing, too many or swapped, from four letters on, and two from eight on. The first letter has to be right, and a word with a digit in it is never taken for another. The most recent is first in each.
3. **Archived**: archived threads, by the same rules in the same order. Each is marked.
4. **Days**, where pads are on: for "today", "yesterday", "tomorrow", the name of a weekday, or a date such as `2027-03-14`, `3/14` or `Mar 14`. Without a year it is the year that brings the day nearest to today. A weekday offers the last one, today included, and the next.
5. **Screens**: each screen of the Desk by its name. They are taken from the router, where each says what it is called, so one that moves is found where it went. One that is not there, such as the open todos where pads are off, is not offered.
6. **Open todos**, where pads are on: by their text. One leads to its line on its day.

- **The last row is always there** and leads to the search with the typed text in it.
- **The part that matched is emphasized**, and each row says quietly how long ago something happened in it, or which day it is from.
- **With nothing typed** it shows the threads the person was in last, the latest first, without the one that is open. So the keys and then Enter lead to the thread before this one, and again back. The screens follow.

**With the keys.** Up and Down move, round and round. Enter opens. Cmd+Enter and Ctrl+Enter open in a new tab. On a device with a mouse the box of the thread that was opened has the focus, so the person can write at once. On a touch screen the keyboard stays away.

**It keeps up with every key**, because the page already has all it looks through. One light answer, `GET /api/threads/titles`, holds the id, title, icon and time of every thread and whether it is archived, and no word of what was said. It is asked for when the page starts and each time the box opens. What the thread list knows since counts before it.

**Which threads the person was in** is kept on the device, in the browser's own storage: the ids of the last 50, latest first, and nothing else of them. The server does not know it, and each device has its own.

For a screen reader it is a dialog with a combobox and its list in named groups. How much was found is said as it changes.

## Pads

The person's own page to type into, one nested list for each day. What a pad is, how it is kept and who may edit it are in [pads.md](pads.md). This is where it is on the Desk.

- **The day's pad is on the front page**, under the path and the day's events, as [below](#the-day-on-the-front-page). There is no Day screen beside it.
- **The open todos of all pads are a view of their own**, by day, the newest first. A row opens the day or the event at that line, and its box checks it off.
- **Search finds lines of pads.** Each is marked as a pad, says its day or its event, and opens it at that line, which is marked for a moment.
- **Lines of a pad can be sent to the bot**, into a new thread or one the person picks, as [pads.md](pads.md#send-to-the-bot) says. The message is the person's, with the lines as a list. It says which pad they are from and leads there.
- A pad is no thread: it has no stage, no unread number and no card, and nothing in it is in what [needs the person](#what-needs-the-person-in-all-threads) or in the [path](#the-path).
- **Where there are no pads, the front page has none**, and the view of open todos is not there. Where they are set up and off, one line in the place of the pad [says why](pads.md#where-pads-are-kept).

Kept by the server on a branch of its own, as [pads.md](pads.md#where-pads-are-kept) says.

## The front page

> Built. Planned and not built: the bot's order and Not now come with [the daily list](#the-daily-list), and Snooze with [its own plan](#snooze).

One page for the day, and the screen the app opens on. It has the path of what needs the person, the day's calendar events and the day's pad.

- **There is one screen about the day.** Not a Today screen beside a Day screen beside a section of the thread list, because then three screens would be about the same day.
- **It is the first of the screens in the bottom bar**, before Chat. It is at the root of the installed app's scope.
- **It stands on what exists**: the cards that need the person, the bot's records that need them, what the bot owes and has scheduled, the calendar's mirror and the day's pad. It needs no stream and no project.
- **Its regions are in one order**, and on a phone they are one column in that order:
  1. The current item.
  2. Then.
  3. Done today, and what the bot owes.
  4. The day's events.
  5. The day's pad.
- On a wide screen the first three stand beside the last two.
- It follows the feed, as every list of what is open does.

### The path

What needs the person, in the order to work it down. It is [the one list](#one-list-composed), with its cards and its records.

- **The order is the bot's once it has released the day's list**, as [The daily list](#the-daily-list) says. Until then it is the one rule of [what needs the person](#what-needs-the-person-in-all-threads).
- **The current item is the first one.** It is shown large: the drawing of its kind, what it asks, why now and what waits on it as its card says them, the icon and the title of its thread, and its one action.
- **Then** is the rest, each in one line as in the view of what needs the person. It shows the next five and leads to that view for all of them. A row leads to its card.
- **With one item there is no Then.** With none, the page says that nothing needs the person, and the day's events and pad follow at once.
- **Finishing the current item moves it to Done today**, and the next one grows into its place. With reduced motion nothing moves.
- **The open todos of a [pad](#pads) are not in the path.** They are the person's own notes. A todo reaches the path only when the person [sends it to the bot](pads.md#send-to-the-bot) and the bot makes something of it.

### Answering in place

**A card is answered on its card.** That holds everywhere else: the drawer, the view of what needs the person and Then only lead to the card, because there the person would not see all of what they answer.

**The front page has one narrow exception: the single main action of the current item.** The reason is what the page is for, which is one thing with its one action. Where all of what is answered is on the page, sending the person into a thread to press the same control adds a step and shows them nothing more.

| The current item is | Its action on the front page |
| --- | --- |
| A record without a card, such as a task | Done |
| A [step for the person](#your-step) whose Done needs no text | Done |
| An [approval request](#approval) with one action | Approve |
| An [ask](#ask) with a recommended option | That option |
| Anything else | Open it, which leads to the card in its thread |

- **It is exactly the same act as on the card.** It is held for the same time to undo, is written as the same answer on the same card, has the same stages and reaches the bot as the same item. Nothing about it says where it was pressed.
- **The page shows what the card shows of what is answered**, before the action can be taken:
  - of a step, its instruction, its numbered lines, its place to go and its texts to copy;
  - of an approval request, the action's line, what it changes, what will be run or sent one tap away, whether it is tied to an exact version, when the request ends, and the mode;
  - of an ask, the question, what the recommended option leads to, and that an answer is never an approval.
- Where the page cannot show all of that, the action is Open it.
- **Anything with words, several options or several actions opens the card**: another option of an ask or the person's own words, decisions to confirm, a request with several actions, a no, a Can't or a Later, and a Done that needs a text.
- Where approvals are off, an approval request only opens.
- The current item always has a second, quiet control that opens its card. A record without a card has its row in the view of what needs the person instead, with all that a row has.

### Done today

- **It counts what the person finished since the day began**, in the Desk's time zone: each answer of theirs that was written on an ask, on decisions to confirm and on an approval request, each Done on a step, and each Done on a record.
- **Not among it**: a Can't and a Later, what the bot withdrew, what ended unanswered, a thread that was archived, and a todo of a pad that was checked off.
- A Done that the bot's check found not done leaves it again, because the step is back in the path.
- It is a number that opens to its lines: what each was, its thread, and when. A line leads to its card.
- **Under it, one quiet line says what the bot owes** and what is scheduled next: "Robin owes 3, 1 past two hours. Next: Mon, Jan 4, 8:00 am". It leads to the view of [what the bot owes](#what-the-bot-owes-in-all-threads). It is not there while nothing is owed or scheduled, and is never added to what needs the person.

### The day on the front page

- **It is not a calendar.** It shows only the events of the day that are actually meetings, where the [calendar](pads.md#the-calendar) is on. Where it is off, that region is not there.
- **A meeting is an event that has other attendees or a join link, and that the person has not declined.** A hold, a focus block, an all-day marker and a reminder are not shown. Anything else of the calendar can go in a briefing, and has no place here.
- **The row of a meeting is for two things**: its join link, one tap away, and its notes, which are its [event pad](pads.md#an-event-pad). Its time, its title and whether it has notes are in it, and nothing else. All of it but the join link leads to the notes.
- **An event is no record.** It gets one only when the person takes notes on it, or when the bot attaches an [annotation](pads.md#annotations) to it, such as `room: 3B`. The header of its pad shows those.
- **An event that has notes or an annotation is always shown here**, also when it would be left out otherwise, such as a hold of the person's own.
- **The day's pad is under them**, where pads are on. Where they are off, that region is not there. With both off, the page is the path alone.
- **This part has a header of its own**: the day, the day before and after, Today and the calendar, and at the other end of the row the way to the open todos. All of them are always there, and none of them moves.
- **Another day is the same page with that day in its address.** It shows that day's events and pad. The path is about now and not about that day, so in its place one line says how many things need the person and leads back to today.
- **The cursor is not put in the pad when the page opens**, so a phone's keyboard does not cover the path.
- The addresses that the Day screen had lead here, each with its date.

## The daily list

> Planned, not built. Plan: [`day-order`](../plans/day-order.md).

The bot's order for the [path](#the-path) of one day. It is one record for each day in the bot's repository, by the [daily list contract](contracts.md#daily-list).

- **The bot proposes the order** from what needs the person: cards and records, named by reference and never copied. It may mix kinds on purpose: a chore, a piece of enjoyable work, a personal task, an ask.
- **It is released once, at a set time.** The person sets the time, and the page says when the list was released. Before the release the path has the order of the one rule.
- **After the release the path has the bot's order.** What the list names and no longer needs the person is left out.
- **Landed since** is what needs the person and arrived after the release. It is one line under Then that says how many there are, and opens to them in the order of the one rule. They count as much as any other, and a row leads to its card. The line says so when one of them ends within 24 hours.
- **Not now** is on the current item. It moves the item to the end of today's path, and the next one takes its place. It holds for today only, and costs no message and no line in a thread.
- **A Not now is written into the day's record at once**, by the Desk. The bot sees it at its next cycle, and nothing is asked of it.
- A day without a released list has the order of the one rule, and nothing is missing from it.

## The buffer

> Not built. Only Landed since is planned, with the daily list. Whether anything is held back from the person's attention is not decided.

- Everything a routine or the bot computes **lands** on the Desk at once.
- **Everything notifies on arrival**, as [architecture.md](architecture.md#live-updates) says of an answer that lands. The release of the day's list orders the path and holds back no notification.
- Principle 4 asks for more: that what lands reaches the person's attention only in a released list, and that between lists only a **breaker** gets through. Whether the release holds notifications back, and for what, is the owner's to decide. Until then nothing is held, and there are no breakers.

## Snooze

> Planned, not built. Plan: [`snooze`](../plans/snooze.md). Two narrow forms of it are built: Later on a [step](#your-step), and a promise of the bot's that [wakes at a time](#scheduled).

One way to put any item down until a time.

- **It is on every kind of item in the path**: each card that needs the person, and a record without one.
- **Until a time**: later today, another day, the start of next week, or the next list.
- **A snoozed item is out of sight.** It leaves the path, the view of what needs the person and its number, and the column Needs you of [Everything](#everything). It sits on the **Snoozed** shelf of the front page with when it comes back, and can be woken there by hand.
- **It comes back by itself.** That costs the person nothing, writes nothing in a thread, pushes nothing and makes nothing unread.
- **Snoozing past a real deadline warns first.** It states the deadline and offers an earlier time. A deadline is the day a step or a record is due, and the end of an approval request.
- **The Desk keeps a snooze with its item**, and brings the item back by its own clock. It is the state of the person's attention and no record, so the bot gets no item for it.
- **Later on a step is this Snooze.** The step keeps Done and Can't. Its way to put it off is the same control, with the same times, the same warning and the same shelf.
- **A promise of the bot's that is [scheduled](#scheduled) wakes by the same clock.** It stays the bot's own way to put down its own promise. It is not on the person's shelf, because it was never theirs to do.

## Everything

> Planned, not built. Plans: [`everything`](../plans/everything.md), over threads only, and then [`streams`](../plans/streams.md).

One screen that says where every open thread stands, without opening any. It is the third of the screens in the bottom bar.

### How a thread stands

It is computed from what is open in the thread, and never stored. The first that holds counts:

| It stands as | When |
| --- | --- |
| Needs you | Something in it [needs the person](#what-is-open-in-a-thread), and is not [snoozed](#snooze) |
| The bot's move | A worker is at it. Or the bot owes something there now that names nothing it waits on |
| Waiting outside | All that the bot owes there now names what it waits on outside the bot. Or nothing is owed, and a pull request or an issue that is named there is open |
| Ready to archive | A card says that [all is done](#all-done) |

- A thread where none of these holds has nothing open, and is in no column.
- A promise that is [scheduled](#scheduled) decides nothing until it wakes.
- An [archived](#archived-threads) thread where something is open is among them, and says that it is archived.

### The screen

- **Four columns on a wide screen**, in the order of the table. On a phone one column is shown at a time, under four tabs with their numbers.
- **A thread is one card in its column**: its icon, its title, what decides its place in a few words, such as "2 questions", "owes 1 · 3 h", "waits on the hut warden" or `TRAIL PR#12`, and since when.
- **A card leads to the thread**, at the item that decides its place. Nothing is answered here.
- One quiet line says how many threads have nothing open, and leads to the thread list.
- **With [streams](#stream), each stream is a row** across the columns, with its name and its summary line. A thread is in the row of its stream, whether it belongs there straight or through a [project](#project), and its card names the project. The threads of projects without a stream are a row of their own, No stream. The threads with no home are the last row, Threads. On a phone the streams are a filter above the tabs.
- **The chip of what the bot owes moves here** from the header of the thread list, and leads to the same view. So the thread list is a list of threads again.
- It follows the feed.

## Pinned work

> Planned, not built. Plan: [`pinned-work`](../plans/pinned-work.md).

- **What a piece of work has made can be pinned above its conversation**: a pull request, an issue, a file, a page. The bot pins and unpins it, with a command.
- **It is a strip above the conversation and not tabs.** The conversation is where the work is steered, and stays in sight.
- A pin shows how its thing stands now, and opens it, as its [reference](#references) or its attachment does. It is never news.
- **A worker can be stopped from its card.** Stop asks the bot's harness to end that worker. The card says that it was asked, and says stopped once the harness reports it. Where the harness cannot be asked, the card has no Stop.
- **A link to an outside conversation** shows in the thread's header, as [Thread](#thread) says. Nothing of that conversation is kept.

Conversation store. A pin is how something is shown, and no fact the bot must act on.

## The bot's records

> Built for tasks and pads, by plan [`contracts`](../plans/contracts.md). Planned: the daily list comes with [`day-order`](../plans/day-order.md), streams with [`streams`](../plans/streams.md) and projects with [`projects`](../plans/projects.md).

Tasks, projects, streams and the daily list are records in the bot's repository, and so are [pads](#pads), on a branch of their own. This follows principle 14 in [principles.md](principles.md): the Desk keeps only what is the Desk's, and what matters outside it is in the bot's repository. [contracts.md](contracts.md) says what each record holds.

- **The Desk shows the record itself**, as it is committed. It keeps no mirror, so nothing on the page can be behind what the bot has pushed.
- **What the person does is written at once**, by the Desk, as one commit with the person as its author. Nothing waits for a turn of the bot (principle 15). Only a change that could not be pushed yet is said to be so.
- **The bot writes the same records** with its own tools, and what it wrote shows once it is pushed.
- **Where both changed one record close together, the person's write stands**, and the bot is shown the difference.
- **The bot learns of the person's changes at its next cycle**, one item for each. A change wakes nothing. A change to a pad gives no item at all.
- **A part of the Desk whose contract is not mapped says that it is not set up.** The rest works.
- A record that is written, by either of them, is never news: nothing is pushed and nothing becomes unread.

## Not planned

These were in the first design. None of them is planned, and each comes back only when use asks for it.

- **The week's aims**: two or three aims on top of the week, with each item naming the aim it serves.
- **Burn**: the tokens spent, by project.
- **A plan on a project**: steps, with what each depends on and awaits. Where a deployment keeps plans, they are in the bot's own records.
- **Snooze until an event**, such as a reply, a merge or a job that ends. It needs a design for what the bot watches.
- **A card for a record of any kind** in a conversation. A record the Desk knows is shown by its name in a message, as [A record and its thread](#a-record-and-its-thread) says.
- **Putting a thread on today's list by hand.** The bot composes the list, and the person says so in the thread.
