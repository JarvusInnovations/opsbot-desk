# Pads

> Built: the records, the editor, the open todos, pads in search, sending lines to the bot, selecting lines and what is done to them, the bot's own lines in a pad, and the pads of events with their annotations. They are on the [front page](model.md#the-front-page), with the day's meetings from the [calendar](#the-calendar)'s reader. The plans are [below](#plans). Under [Open](#open) is what is not decided.

A pad is a page the person types into: one nested list, for a day or for a calendar event. It is the person's own space on the Desk. Principles are in [principles.md](principles.md), the rest of what the Desk holds is in [model.md](model.md), and how it is built is in [architecture.md](architecture.md).

## Why it exists

A person jots things down through the day: a thought, a number, what was said in a meeting, something to do later. On the Desk today, every place to type is a message to the bot, and the bot starts working out what to do with it.

A pad is a place to write that asks nothing of anyone. There is always one for today, and it is blank until the person types. The bot can read pads when it is told to. It is never set off by them.

## Scope of the first version

- **Day pads and event pads, and nothing else.**
- None of these is in scope: tags and fields, search across old notes, links between notes, tasks that are not tied to a day, and quick capture from the phone apart from opening the Desk and typing.
- **Nothing is imported** from the notes tool the person used before.
- **No offline editing.** A pad is edited while the Desk can reach its server.

## A pad

One nested list. Each line is a bullet, an open todo or a done todo.

| Key | It does |
| --- | --- |
| Enter | Makes a new line |
| Tab | Indents the line under the one above. An empty todo becomes a bullet |
| Shift+Tab | Unindents it. An empty todo becomes a bullet |
| Cmd+Enter, or Ctrl+Enter | Changes what the line is: bullet, then open todo, then done, then bullet again |
| Alt+Up and Alt+Down, Option on a Mac | Moves the line up or down, with the lines under it |
| Backspace at the start of an empty line | Unindents it, as Shift+Tab does. At the left edge, it joins the line above |
| Backspace at the start of a line with text | Joins it to the line above |
| Cmd+Z and Shift+Cmd+Z, or with Ctrl | Takes the last change back, and puts it there again |
| Shift+Cmd+Enter, or with Ctrl | [Sends](#send-to-the-bot) the line to the bot, once the person says where to |
| Shift+Down at the end of a line, Shift+Up at its start | [Selects](#selecting-lines) whole lines |
| Escape | Leaves the outline, since Tab does not |

- **Enter in the middle of a line splits it**, and what is under the line goes with the second part. At the end, the new line is as deep as this one and comes after what is under it. At the start of a line with text, the new line is above it.
- **A new line is what the line before it was, and never done.** After a bullet it is a bullet. After a todo it is an open one, also when that todo is done. The same holds for the second part of a line that was split and for an empty line put in above.
- **An empty todo that is indented or unindented becomes a bullet**, open or done, with whichever key or control. So Enter on an empty line, which unindents it, ends a list of todos. At the left edge, where it cannot go further out, Enter makes an empty todo a bullet and does nothing to an empty bullet. A todo with text stays one wherever it goes, and so does what is under the line.
- **A line is never more than one level deeper than the one above it.** What is under a line moves with it.
- **Pasted text with line breaks becomes lines**, nested as it was. Bullets and boxes at their start are read, and everything else stays as typed.
- **On a phone, a small bar above the keyboard** has indent, unindent, the change of what the line is, and sending it.
- **A branch cannot be collapsed** in the first version.
- **There is no formatting.** No headings, no bold, no tables. What is typed is shown as typed.
- **The one exception is a link.** A web address in the text can be opened. It is held to what a link in a message is held to ([architecture.md](architecture.md), *Stores*): `http`, `https` and `mailto`, opened apart from the Desk.
- **A line can end in a mark**, which the editor shows as a quiet tag and the person does not type: that it was [sent](#send-to-the-bot), or that it is [the bot's](#the-bot-and-the-pads).
- A pad has no title of its own. A day pad is named by its date, an event pad by its event.
- **There are two kinds**: one for each day, and one for each calendar event the person opens.

## Selecting lines

What can be done to a line is one list. It is in the menu of the line, for that line, and in a bar under the pad, for all lines that are selected.

- **The menu of a line begins with Select line(s)**, then a divider, then the list. Its actions work on that one line, and nothing has to be selected for them.
- **The list, in this order**: Copy, Send to the bot, Move, Indent, Unindent, Delete. Where a line has the bot's tag, [taking that off](#the-bot-and-the-pads) comes after them in the menu, and stands beside the count in the bar.
- **A line with others under it can be copied alone.** Its menu has Copy line, for that line and nothing under it, and then Copy with nested lines, which is the Copy of the list. Where nothing is under the line there is only Copy. Copy line is not in the bar.
- **Select line(s) begins with that line selected.** So does Shift with Up or Down. Each line is then a box: a tap selects it or lets it go, and nothing can be typed. The bar says how many are selected, and how many lines go along in all. Done and Escape end it.
- **With the keyboard**, Up and Down go from line to line, Space selects one, Shift with Up or Down selects on from there, Enter sends, and undo works as in the text. The bar is the next stop of Tab.
- **Selecting a line does not select what is under it**, but in everything that is done the lines under it go along, and are shown so. One under a selected line can be selected as well, and nothing is done to it twice.
- **What cannot be done to the selection is there and cannot be pressed.**
- **The selection stays** after Copy, Move, Indent and Unindent. It ends with Delete and once the lines are sent.
- **All of it is a change like typing**: each action is one step to undo, and is saved as the rest is.

| Action | What it does |
| --- | --- |
| Copy | Puts a nested Markdown list on the clipboard, in the order of the pad, as deep as the lines are below the shallowest selected one. A todo is `- [ ]` or `- [x]`. The marks at the end of a line are left out. The page says that it was copied |
| Send to the bot | [Below](#send-to-the-bot) |
| Move | Asks where to, as below |
| Indent | Puts each selected line one level in, under the line before it that is as deep. One without such a line stays, and so does a selected one right after it, or the first would end up over the second |
| Unindent | Moves the whole selection one level out. It ends when the shallowest selected line is at the left edge, so the lines keep their levels among each other and are never flattened |
| Delete | Deletes one line at once. With more than one, those under it included, it asks once and says how many |

- **After Move and Delete the page offers Undo** for 10 seconds, or until the next change. A phone has no key for it.

### Moving them

- **A line across the outline says where they go.** It begins right above the selection, and nothing has moved yet.
- **It is dragged by finger or mouse, as often as one likes.** It goes from one place between lines to the next, and sideways for the level. At the edge of the screen the outline goes on under it. What can be taken is 2.75rem high and as wide as the outline.
- **With the keyboard** Up and Down take it to the next place, Left and Right change the level, Enter moves the lines and Escape goes back.
- **Only valid places are offered**: none inside the selection, and no level at which a line that was not selected would end up under what was moved, or the moved lines under none.
- **The bar has only Move and Cancel meanwhile.** Move puts the selected lines there in the order of the pad. The first is as deep as the line says, and the others are as deep to each other as they were, as far as there is a selected line to be under. Cancel goes back to the selection as it was.
- Move in the menu of a line does the same for that line. Once it is moved, the person is back in the text.

## The day on the front page

The day's pad is a part of the [front page](model.md#the-front-page), which is one page for the day. [model.md](model.md#the-day-on-the-front-page) says how the page is laid out. This is what the pad and the day need of it.

- **There is no Day screen of its own.** Not one beside the front page, because then two screens would be about the same day.
- **The pad is under the path and the day's events.** It is there for today, blank until something is typed.
- **The cursor is not put in the pad when the page opens**, so a phone's keyboard does not cover the path. A tap in the pad puts it there.
- **A calendar leads to any other day**, past or future, and each has its own pad.
- **Days that have notes are marked** in the calendar.
- **The day's meetings are listed above the pad**, where the [calendar](#the-calendar) is turned on. Only events that are [actually meetings](#the-calendar) are shown. Each has its join link, and the rest of its row opens its own pad. Among them, by their start, are the pads of events that [were cancelled or are gone](#an-event-pad).
- **The header of the day leads to the [open todos](#open-todos).**
- **The header holds still.** It has three rows: a word for the day with what there is to say about it, the date on one line, and the controls. That is so at every width, for every date and in every state. The controls are one row: at its left the ways to other days, which are the day before, the day after, Today and the calendar, and at its right edge, apart from them, the open todos. All of them are always there, in this order and in the same places.
- **What comes and goes has a place where it moves nothing.** "Editing here" and "Read only" are in the header's first row. Which device has the pad, with **Edit here**, is a bar at the bottom, where the save bar is otherwise. So is the word that the connection is lost.
- **Today always leads to the day it is at the press**, also from a page that was left open overnight. On that day it goes to the top of the pad.
- **A day is called today only while it is.** A page that is open at midnight stays on its day, which is called yesterday from then on. When the page was out of sight and comes back, it shows the new day, unless its address names one.
- **Which day is today, and which day an event is on, is decided in one time zone**: the person's, which is a setting of the Desk. A person who travels keeps that zone. Following them is out of scope.
- **The [path](model.md#the-path) beside it is another thing.** It is what needs the person, in the bot's order. A day pad is written by the person alone, and nothing in it is in the path.
- **The addresses of the Day screen lead to the front page**, each with its date.

## An event pad

- It belongs to one calendar event, and is opened from that event on the front page.
- **The whole row of the event is the way in**, by mouse, touch and keyboard, apart from its join link, which opens the meeting and not the pad. The row says "Add notes", or how many lines of notes there are.
- **It is a page of its own**, with an address of its own. Its header has the way back to the day, the event's title, its day and hours, its join link and its [annotations](#annotations). Under it is the outline. Where there is a keyboard the cursor is in it at once. On a phone it is not, because the keyboard would cover the page.
- **An event has a record only when there is something to keep**: the person took notes on it, or the bot attached an [annotation](#annotations) to it. The calendar is not copied into records.
- It works as a day pad does in every way.
- **An event that repeats has one pad for each occurrence.** What was written at one meeting is not on the next one's pad.
- Its record keeps what the Desk last saw of the event: its id, which calendar it is from, its start and its title. So the pad still says what it was for when the calendar no longer does.
- **A pad keeps its text whatever becomes of its event.**
- **It follows an event that moved** to its new day, and is opened from the event there. The record stays where it is in the repository, and its `start` says which day shows it. The server sees a move when it reads the new day, and writes it as a commit of its own that changes no line.
- **The pad of a cancelled event stays reachable from the day it was on.** That day lists it with the title last seen, and says that the event was cancelled. One whose event is gone from the calendar without a word is listed there the same way, without that word.
- **The front page finds event pads by their fields**, and not by their folder.

### Annotations

A few facts about an event that the bot, or the person's own tooling, attaches to its pad.

- **An annotation is a label and a short value**, such as `room: 3B`. They are a field of the pad's record, and not lines of its outline.
- **The header of the pad shows them**, each as its label and its value, in the order given. The Desk does not interpret them. A value that is a whole `http` or `https` address is a link, opened apart from the Desk. Any other value is words, whatever is in it.
- **There are few of them, and they are short**: at most 6, each a label of at most 30 characters and a value of at most 300, on one line and with nothing hidden in either. More is refused, and nothing is written. What got into the record past the server and does not keep to this is not shown.
- **They are set with a command of the skill, through the server**, as the bot's lines are. Setting them changes no line of the outline, and does not wait for a device that holds the lock, because the outline is not touched. What is typed there is not behind for it: the version of an event pad is that of its text alone.
- **The bot names the event by Google's id**, which its own calendar tool gives it, and the calendar where several have that event. The command tells it nothing else of the event.
- **The server has to know the event**: it has read it, or it has a pad. So an event further on than the [next 7 days](#the-calendar) is annotated once its day is near.
- **The bot may make a pad's record only to carry them.** The pad is then blank, with its header filled. It is tied to its event as any event pad is: by the calendar and the event's id, and for an occurrence the day it was first seen to start on.
- **It follows its event as any event pad does**: to a new day when the event moves, and it stays reachable from the day it was on when the event is cancelled.
- **An event with annotations is listed on its day** whatever it is, by [the rule for what is shown](#the-calendar).
- Setting them gives the bot no item and wakes nothing, and is never pushed.
- What a deployment uses them for is its own, and is not described here.

## Where pads are kept

A pad is the person's own words, which they must be able to read, review and take away without the app running. So it is a record in the bot's repository, and not a row of the conversation store. That is where principle 14 wants what matters outside the Desk, and a branch of its own there counts. The [day note](contracts.md#day-note) and the [event pad](contracts.md#event-pad) are two of the Desk's contracts.

- **Each pad is one gitsheets record in Markdown.** The outline is the body. The structured fields are the frontmatter.
- **Pads are kept on a branch of their own in the bot's repository**, `desk/pads` unless the setting `DESK_PADS_BRANCH` names another. The branch holds the two pad sheets and their gitsheets configuration and nothing else, and it has no history in common with the default branch. The server creates it on first use. gitsheets calls this a headless layout. The remote of that repository is a setting. Without it, and without the [checkout](#pads-in-the-bots-own-checkout) of before, there are no pads.
- **The server commits there through gitsheets, in [a clone of its own](architecture.md#the-bots-records)**, and never opens the bot's checkout. Nothing on the default branch changes when a pad is saved. The person is the author of what they saved.
- **The bot reads pads through the Desk's commands** (`pads read`, `pads list`, `pads todos`), or from the branch with git. It never checks the branch out.
- **The server pushes the branch itself**, after each save. A push that fails is tried again, and the health answer says how many saves wait for it. The bot's side pushes nothing of it.
- **The body is a plain nested list.** A bullet is `- `, an open todo is `- [ ] `, a done one is `- [x] `. A level is two spaces. Nothing else is written there.
- **The body is stored exactly as the editor wrote it**, without line breaks at its two ends. The two sheets turn off gitsheets' reformatting of a Markdown body (`normalize = false` under `[gitsheet.format]`), because a save is checked against the version it was based on.
- **There are two sheets**, one for day pads and one for event pads.

  | Field | Day pad | Event pad |
  | --- | --- | --- |
  | `date` | Its day | |
  | `id` | | `<calendar key>--<the event's id, made safe for a path>`, and for an occurrence of a repeating event `--` and the date that occurrence was first seen to start on |
  | `calendar` | | The key of its account and calendar |
  | `event` | | The event's id at Google, as it is |
  | `first_start` | | The start when the pad was made. It never changes, and it alone says which folder the record is in |
  | `start` | | The start as last seen. It says which day shows the pad |
  | `title` | | The title as last seen |
  | `cancelled` | | Set once the event was seen to be cancelled |
  | `annotations` | | Optional. A list, so that it keeps its order. Each has a `label` and a `value` |
  | `lines` | How many lines have text | The same |
  | `open_todos` | How many of them are open todos | The same |

- **Made safe for a path** means: letters, digits, `-` and `_` stay, and every other character becomes `_`. An id that had to change, that is very long or that has `--` in it ends in a short hash of the id as it was, so no two become the same. The same holds for the key of the calendar.
- **Day pads are in folders by year and month.** Event pads are in folders by the year and month of `first_start`, and then by `id`.

  ```
  pads/days/2027/03/2027-03-14.md
  pads/events/2027/03/work--evt7f3a--2027-03-14.md
  ```

  ```markdown
  +++
  date = "2027-03-14"
  lines = 4
  open_todos = 1
  +++

  - Hut trip in May
    - [ ] Ask the warden about the stove
    - [x] Book the train
  - The ridge path is closed until April
  ```

- **Git keeps every version.** Nothing of a pad is overwritten for good.
- **A pad that was never typed in is no record**, unless the bot made one to carry [annotations](#annotations).
- **A pad that is emptied again keeps its record**, with an empty body. Its day is no longer marked: a day is marked when its pad has a line with text.
- **They are kept for good.** Nothing removes a pad by age.
- **The repository is the export.** The person takes their pads away as the files they are.
- **A server that is set apart has pads as any other**, because it works in its clone.
- **Pads that are meant to be there and are off say so.** Where the deployment has set them up and they cannot be used, the front page has one line in the place of the pad: that it is not here now, and why. A Desk that never had any says nothing.
- **Nothing is lost while they are off.** Text that could not be saved stays on its device and is offered when the pad opens again, and lines of the bot's wait.
- The server reads a pad from the record each time it is opened, so a change made in the repository shows.

### Pads in the bot's own checkout

> For one more release. Plan [`mirror-removal`](../plans/mirror-removal.md) takes it out.

- **A Desk that names the bot's checkout and no remote keeps its pads there, as it did before there was a clone.** So an update changes nothing for it. The server commits to the same branch in that repository, and never to the checked-out files or the index. The branch may not be checked out. A script of the skill (`cycle.d/end`) pushes it at the end of each cycle.
- `status` says that they are kept the old way and what to set. It is no fault.
- **A remote always wins.** Once one is named, pads are in the clone.
- **The remote has to have every pad that was saved in the checkout first.** Until it has, pads stay off, and the page and `status` say why. Otherwise the two would part. The server looks at the one branch there and at nothing else, and only until that is so. It remembers which checkout it was, so this holds when the setting is taken out too early.
- A server that is set apart has no such way, and does not look.

## Saving

- **A pad with unsaved changes shows a bar.** It has a countdown to the autosave, **Save now** and **Discard**.
- **The countdown is 20 seconds, and starts again at each keystroke.** When it runs out, the pad is saved.
- **Leaving the pad saves it**: going to another pad or screen, hiding the page, or closing it.
- **Discard returns the pad to its last saved text.** What was discarded is kept on that device until the next save, to restore or to copy from.
- **Text that could not be saved when its page was closed** is offered when the pad is opened there again. It can be put back while nothing was saved since. After that it can only be copied.
- **A save is a commit.** Each save, by the countdown or by hand, is one commit on the pads' branch, with the person as its author. It does not mix with the bot's own history. Saved text is in no second place between commits: what is saved is what the repository has, and what the bot would read.
- **The commit says which pad and how much**: `pads: 2027-03-14 (4 lines)` for a day, and `pads: Trail committee (12 lines)` for an event, by its title.
- **A save is the whole body**, with the version it was based on. The server refuses one based on an older version, and changes nothing. The page then does as it does when it loses the lock.
- A save with nothing changed is no commit.
- **A save can have more in it than was typed**: a mark of a sent line, or lines of the bot's, that waited. The answer then has the whole body, and the page puts what is new into the text that is typed. So it does when the pad was changed by nothing else than that.
- A saved change is a notice in the feed that names the pad and carries no words, as every notice does.

## One device at a time

A pad is edited on one device at a time. There is no merging of two edits.

- **Opening a pad to edit takes its lock.** The lock names the device that holds it.
- **It renews while the editor is in use, and lasts 2 minutes after the last keystroke.** It is given up at once when the page is hidden or closed.
- **A device is named by its browser and its platform**: "Chrome on Mac", "Safari on iPhone". A label the person gives a device is for later.
- **Every other device and tab shows the pad read-only**, and says which device holds it. What is saved there shows as it is saved.
- **Another device may take over** once the lock has ended, or at once with **Edit here**.
- **The first device is told that it lost the lock.** Its editor becomes read-only and says where the pad is edited now.
- **What it had typed and not saved is not lost.** The page keeps that text on its own device and shows it beside the pad as it now stands, to copy from. Nothing is put back into the pad by itself. The person discards it when they are done with it.
- **The lock is held by the server and is not structure.** It is gone after a restart, and nobody acts on it.

## The bot and the pads

**A pad is the bot's to read and to add to, as any record in its repository is. What sets it apart is attention**: working on a pad goes through no turn of the bot and takes none of its attention (principle 15).

**Typing in a pad never wakes the bot.**

- A change to a pad is **no check item**, puts **no line in the wake file**, and is **never pushed**.
- Its notice in the feed is for open pages. The heartbeat script passes over it, as it does for a title the person changed.
- It moves no thread, makes nothing unread, and is not in the number of what needs the person.
- **This is an exception to a rule of the architecture**, which makes a structure change by the person a check item. [architecture.md](architecture.md) names it there.

**The bot reads pads in two cases only**: when the person tells it to, and inside a routine the person has named for it.

- **A routine that may read pads says so in its own definition**, in the bot's repository. One that does not say so does not read them.
- **The bot reads with the skill's commands**, which ask the server: one pad, the pads of a range of days, and the open todos. So it reads what was saved last.
- The records are in its repository as well, on [their own branch](#where-pads-are-kept), and it can read them there with git. They are never among its checked-out files.
- **No recall names the pad sheets.** The kit puts a sheet's rows in front of the bot only where a recall says so, and the skill adds none for pads. So a cold start, a cycle's end and a check item bring none of them.
- The deployment's rule card says that pads are read and added to on the person's word or in a routine that says so, and not otherwise. This is a rule for an honest bot and no boundary: the records are in its repository.

**The bot does not write into a pad on its own account.** It is the person's space.

- **The bot adds lines to a pad in two cases only**: when the person asks for it, in words, and when a routine of the bot's says so.
- **A routine that may add lines says so in its own definition**, with which pad and what, in the bot's repository. This is apart from leave to read: one that says it reads pads may not write in them, and one that adds lines may not read them for it.
- **It adds them with a command of the skill**, through the server, and never by writing the file. So the lock and the version hold for it too.
- **Its lines are marked as the bot's**: each ends in ` ^bot`, which the editor shows as a quiet tag. It is plain text that no Markdown reader changes, and it reads as what it is in the file. A line the person then edits keeps the mark until they take it off, which the menu of the line offers, and the bar for [selected lines](#selecting-lines).
- It adds lines at the end of the pad, at the left edge, each a bullet or an open todo. It does not change or remove what the person wrote, nor its own lines.
- **Once added, the lines are the person's** to change, check off, move or remove, as any other.
- **The pad of an event gets lines only once it has a record.** Without one the Desk does not know which event it is.
- **While a device holds the lock, the lines wait.** The server keeps them and adds them with the person's next save, in the same commit. If the lock ends with nothing saved, they are added then. With the lock free they are added at once, as a commit whose author is the bot. Lines that wait are kept through a restart of the server, which ends every lock, so they are added once it is back.
- **What is being typed stays as it is when lines arrive.** The page puts them in below it, and undo does not take them out again.
- **Adding lines tells nobody.** It wakes nothing and is never pushed, and the bot gets no item of it.
- **A line cannot become a task record directly** in the first version. It goes through a thread, as below.
- Nothing the Desk or the bot computes lands in a pad otherwise.

## Send to the bot

The one way a note reaches the bot without being asked for.

- **The person selects lines and sends them.** It starts a new thread, or posts into a thread the person picks. Nothing is sent before they say which.
- **The lines under a selected line go with it**, whether or not they are selected too.
- **One line is sent from where the cursor is**: with the key, from the menu of the line, or from the bar above a phone's keyboard.
- **Several are [selected](#selecting-lines) first**, and sent from the bar or with Enter.
- **Before it goes, the person sees what goes**, as a list, and picks a new thread or one of theirs.
- **A send is a save of the pad.** What is typed and not saved is saved first. It needs the lock and the latest version, as every save does, and where either is missing nothing is sent and the page says so.
- **An empty line says nothing.** It cannot be sent, and it is left out of what it is sent with, unless something is written under it.
- **The lines arrive quoted, in a message from the person.** It is a message like any other: it wakes the bot, has its stages and can be answered.
- **Each line keeps what it was.** One sent as an open todo arrives marked as an open todo, a done one as done, a bullet as a bullet. The item the bot gets says so for each line, with how deep it stands in the pad, and says which pad they are from: the day, or the event. The message says which pad as well, and leads there.
- **The marks at the end of a line are not sent**, neither the bot's nor those of an earlier send.
- **The answer comes in the thread** and nowhere else. Nothing of it lands in the pad.
- So the two of them can decide in the thread whether a todo becomes something more. Sending decides nothing by itself.
- **The pad keeps the lines.** Nothing is moved out of it.
- **Each selected line gets a mark that leads to the thread.** It is a link at the end of the line's own text, ` [sent](/chat/<thread>)`, which the editor shows as a quiet tag. A line sent twice has two. It comes after ` ^bot` where a line has both. A line that went along with one above it gets none.
- **A mark stays when typing is undone.** What was sent cannot be taken back, so undo passes over it.
- **The message is first and the marks follow.** Marks that could not be written are written with the next save of that pad, on the lines as they are by then. One whose line has other words by then is left out.
- **After that the two are apart.** A later change to a sent line, checking it off included, tells the bot nothing.

## Search

- **Pads are in the Desk's search**, day pads and event pads alike.
- **What is found in a pad is marked as a pad**, with its day or its event, and leads to that pad.

## Open todos

- **An open todo stays in its pad.** It is not in Needs you, not in the [path](model.md#the-path) of the front page, on no list the bot orders, and in no count. The pad stands beside the path on that page, and the two stay apart: a todo is the person's own note. It reaches the path only when the person [sends it to the bot](#send-to-the-bot) and the bot makes something of it.
- **A view of its own lists the open todos of all pads**, day pads and event pads alike. It opens from the header of the day on the front page.
- **The newest day is first.** An event pad counts by the day that shows it. Each todo says which pad it is in and leads there.
- **A todo can be checked off there.** That is a save of its pad, through the same lock: where another device holds it, the view says so and changes nothing.
- A todo that is checked off leaves the view.

## Defaults that may be tuned

These were set by the design lead to start the build. Each is a rule until it is changed here.

| What | Default |
| --- | --- |
| Countdown to the autosave | 20 seconds |
| How long the lock lasts after the last keystroke | 2 minutes |
| What a device is called | Its browser and platform |
| The branch pads are kept on | `desk/pads` |
| The commit of a save | `pads: <day or event title> (<n> lines)` |
| The mark of the bot's line | ` ^bot` at its end |
| The mark of a sent line | ` [sent](/chat/<thread>)` at its end |
| Moving a line | Alt+Up and Alt+Down |
| Sending a line | Shift+Cmd+Enter, or with Ctrl |
| How long Undo is offered after Move and Delete | 10 seconds |
| The order of the open todos | Newest day first |
| The open day is asked for again | Every 5 minutes while the front page shows it |
| Today and the next 7 days are asked for again | Every 30 minutes |
| A mirror is stale | After 1 hour |
| The time zone | One, from the Desk's settings |

## The calendar

The Desk comes with a Google Calendar integration of its own. The server reads the events of the days it shows, directly. No model and no bot is in the path. This follows [Reading GitHub](architecture.md#reading-github): the server alone talks to the service, and only reads.

**It is off until it is configured.** It reaches outside the Desk, so the deployment turns it on (principle 10). The Desk is complete without it.

**What it is for.** The front page is not a calendar, and this does not mirror one. It gives quick access to the join link of a meeting, and a place to jot notes for it.

- **Only events that are actually meetings are shown**: an event that has other attendees or a join link, and that the person has not declined.
- **Not shown**: a hold or a focus block, which has neither, an all-day marker, a reminder, and anything the person declined. What else is in the calendar can go in a briefing.
- **The row of a meeting has two things**: its join link, one tap away, and its [pad](#an-event-pad), which all the rest of the row leads to.
- **An event that has notes or an annotation is always shown**, whatever it is, a solo hold included, so that nothing that was written or attached is lost from sight. One whose notes were emptied again, and that has no annotation, is shown only if it is a meeting.

**What is read.**

- **Only what the front page shows**, for each event:

  | Field | What it is |
  | --- | --- |
  | `id` | The event's id at Google |
  | `calendar` | Which account and calendar it is from |
  | `start` | When it begins: a time with its offset, or a date for an all-day event |
  | `end` | When it ends, the same way |
  | `all_day` | Whether it is an all-day event |
  | `title` | What it is called |
  | `others` | Whether it has attendees besides the person |
  | `declined` | Whether the person declined it |
  | `kind` | Whether Google calls it a focus block, time out of office or a working place |
  | `join` | Its join link, from the event's own conference |

- **Nothing else is asked for or kept**: no names or addresses of attendees, no descriptions and no places. Of the attendees only the two facts above are kept. More is added only when the person asks.
- **A join link is an `https` address**, and opens apart from the Desk. One that is written only in an event's place or description is not found, because those are not read.
- **The Desk's sign-in already allows all of this.** Its scope for events covers attendees and conference links, so no account has to sign in again.
- **The scope is read-only.** A credential that could write is not needed, and the server never uses one to write.
- **No calendar is ever written to in this version**: no event is made, changed, answered or deleted.
- **Several accounts and calendars are merged** into one list for the day, in the order of their start, all-day events first. Each event says which account and calendar it is from.

**The settings.**

- **Which Google accounts, for each which calendars, and for each account a credential.**
- **The credential is named by a setting, one for each account**, in the manner of `DESK_GITHUB_TOKEN_FILES`: the path of a credential file.
- **The server also needs what the application is registered as**, to trade the sign-in for access: its id and its secret. The setup step puts a copy in a file that only the server's user reads, and a setting names that file.
- **Whose a credential is comes from the setting alone**, and never from the name of its file.
- **The credential is the server's.** It goes to Google's own addresses and nowhere else: not to the page, not to the bot, not into the log or an error. A redirect to any other address is not followed.
- **Nothing is shared between accounts**: each has its own credential, its own pace and pauses, its own memory of what it was refused, and its own earlier answers.

**The bot sets it up.** There is no Desk without a bot (principle 13), so this is the only way the integration is configured.

- **A step of the skill, in the manner of `install`, writes these settings.** It reuses the application the deployment's own Google tooling is registered as, and nothing more of that tooling: not its sign-ins, and not its tokens.
- **The Desk gets a sign-in of its own, which can only read calendars.** For each account the step prints a sign-in link that asks Google for read-only calendar access and for nothing else. The person opens it and allows it once. What comes back is kept for the Desk alone, in the file the setting names, and the server trades it for short-lived access itself.
- **So the Desk never holds a credential that can write**, or one that reaches mail, files or anything but calendars, whatever the deployment's own tooling is allowed to do.
- It lists the accounts and their calendars it finds, and the person says which to show. It prints what it wrote, and never any part of a credential.
- **The server does not read another tool's credential store by itself at run time.** It reads only what a setting names. Where a setting names a file that the deployment's Google tooling keeps, that is the deployment's choice, made in the settings and in sight.
- **On a server that is set apart, the step prints the settings and the person puts them in place**, as for every other setting of such a server. The bot must not be able to change what the server reads.
- The step is run again to add or drop an account or a calendar. It changes nothing at Google.

**The mirror.**

- **The server keeps the latest answer for each day, as a mirror**, with when it was read. It is in the conversation store. Nothing in it is changed by hand.
- **The server's own poll fills it.** The bot tells it nothing and is told nothing: a change of an event is no check item and wakes nothing.
- **A mirror is stale after 1 hour.** The screen then says since when: as of 3 h ago.
- **Which day an event is on is decided in the person's time zone**, from the Desk's settings. An event that spans midnight there is on each day it touches.
- **What is not whole is not said.** A day for which one account could not be read keeps what it had for that account, with its age, and is not shown as complete.
- A change is a notice in the feed that names the day and carries no words. The page then asks for that day.
- An event title is never pushed and never reaches a push service.

**Pace**, in the manner of the GitHub reader.

- **Only days that matter are asked for again**: the day that is open on a page, and a set range around today. The open day is asked for again every 5 minutes while the front page shows it. Today and the next 7 days are asked for again every 30 minutes.
- **Each request names the version it has**, so one that finds nothing new is cheap. Where Google offers a way to ask only for what changed since the last answer, the server uses it.
- **Requests go one after another for each account**, under a fixed limit in a minute, whatever is due.
- **The server stops for as long as Google says** when it is refused for asking too much, and keeps well under the account's limit, because the credential may have other uses.
- A past day is asked for again only when the person opens it.

**When a credential no longer works.**

- **A refused or expired credential stops only its own account.** The others go on. No other credential stands in for it.
- **The skill's `status` and the health answer say how each account does**, by its account, in one sentence: read, refused, expired, not reachable. Neither shows any part of a credential.
- The front page says which account could not be read, and shows what the mirror has with its age.

**Without it.** With the integration off, the front page has no events. The pad, the calendar to move by and the marks work all the same. Pads of events that were made before stay records.

**Other calendar services** are out of scope for the first version.

## What this changes in the other specs

- **[architecture.md](architecture.md), *Joining the bot's loop* and *Stores***: changed with this draft. A change to a pad is named as no check item, and pads are in the list of what structure is.
- The rest is changed on the pull request of the plan that builds it:
  - **[architecture.md](architecture.md), a section beside *Reading GitHub***, and a row in the table of extensions that says the calendar is off by default, as principle 10 asks of everything that reaches outside. Plan `calendar-reader`.
  - **The README's table of settings and the skill**: the repository and the branch for pads, and the time zone (plan `pad-records`), the settings for accounts, calendars and the sign-in, the setup step and the `status` row (plan `calendar-reader`).
  - **[model.md](model.md)**: a section for the pad, the day screen and the view of open todos, and pads in what *Search* finds. Plan `pad-editor`.
  - **[principles.md](principles.md)**: principle 1 says anything can start as a message. A pad is a second place to start, and one that is no conversation. Plan `pad-editor` names it there as the exception.
- Decision 0001 kept messages out of git because "a commit for each would bury the repository's history and make every sync slower". A save is one commit on a branch that has nothing else on it, so the repository's history stays as it is. The countdown is what keeps the commits of a pad few.

## Plans

| Plan | What it builds | Needs |
| --- | --- | --- |
| [`pad-records`](../plans/pad-records.md) | The two sheets, reading and saving, the lock, the feed, the bot's read commands | |
| [`pad-editor`](../plans/pad-editor.md) | The editor, a Day screen without events, open todos, search | `pad-records` |
| [`pad-send`](../plans/pad-send.md) | Send to the bot | `pad-editor` |
| [`pad-select`](../plans/pad-select.md) | Selecting lines: one list of actions, and moving them | `pad-send` |
| [`calendar-reader`](../plans/calendar-reader.md) | The Google Calendar reader, its setup and its mirror | |
| [`front-page`](../plans/front-page.md) | The day's events and pad on the front page, in place of the Day screen | `pad-editor`, `calendar-reader` |
| [`event-pads`](../plans/event-pads.md) | The pads of the day's events | `pad-editor`, `calendar-reader`, `front-page` |
| [`pad-bot-lines`](../plans/pad-bot-lines.md) | The bot adding lines, when asked or in a routine | `pad-records` |

## Open

What is the owner's to decide.

- **What happens when Google ends a sign-in**: how the person is told, and whether the link is offered again on the front page or only through the bot. Until it is decided, `status`, the health answer and the front page say which account could not be read, and nothing is pushed.
