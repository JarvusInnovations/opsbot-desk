# Pads

> **Draft.** Nothing here is built, and there is no plan for it yet. It says what was decided and, under [Open](#open), what was not. It does not merge until the open questions are settled and a plan rides with it.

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
| Tab | Indents the line under the one above |
| Shift+Tab | Outdents it |
| Cmd+Enter, or Ctrl+Enter | Changes what the line is: bullet, then open todo, then done, then bullet again |

- **On a phone, a small bar above the keyboard** has the same three: indent, outdent, and the change of what the line is.
- **There is no formatting.** No headings, no bold, no tables. What is typed is shown as typed.
- **The one exception is a link.** A web address in the text can be opened. It is held to what a link in a message is held to ([architecture.md](architecture.md), *Stores*): `http`, `https` and `mailto`, opened apart from the Desk.
- A pad has no title of its own. A day pad is named by its date, an event pad by its event.
- **There are two kinds**: one for each day, and one for each calendar event the person opens.

## The day screen

- **It is a screen of its own**, apart from the chat and from the daily list.
- **It opens at today.** The pad is there, blank until something is typed, with the cursor ready.
- **A calendar leads to any other day**, past or future, and each has its own pad.
- **Days that have notes are marked** in the calendar.
- **The day's calendar events are listed on it**, where the [calendar](#the-calendar) is turned on. Each opens its own pad.
- Which day is today is the page's to say, because only the page knows the person's time zone.
- The [daily list](model.md#the-daily-list) is another thing: the bot composes it, and the person works it down. A day pad is written by the person alone. How the day screen stands to it and to the front page, and which screen the app opens on, is [open](#open).

## An event pad

- It belongs to one calendar event, and is opened from that event on the day screen.
- It works as a day pad does in every way.
- **An event that repeats has one pad for each occurrence.** What was written at one meeting is not on the next one's pad.
- **A pad keeps its text whatever becomes of its event.**
- **It follows an event that moved** to its new day, and is opened from the event there.
- **The pad of a cancelled event stays reachable from the day it was on.** That day lists it with the title last seen, and says that the event was cancelled.
- Its record keeps what the Desk last saw of the event: its id, which calendar it is from, its start and its title. So the pad still says what it was for when the calendar no longer does.

## Where pads are kept

A pad is structure in the sense of decision [0001](decisions/0001-two-stores.md): the person's own words, which they must be able to read, review and take away without the app running.

- **Each pad is one gitsheets record in Markdown.** The outline is the body. The structured fields are the frontmatter.
- **The body is a plain nested list.** A bullet is `-`, an open todo is `- [ ]`, a done one is `- [x]`. A level is two spaces. Nothing else is written there.
- **A day pad's fields**: its date.
- **An event pad's fields**: the event's id, which calendar, its start, and its title as last seen.
- **Day pads are in folders by year and month.** Event pads are in folders by the year and month of the event's start, and then by the event's id.

  ```
  pads/days/2027/03/2027-03-14.md
  pads/events/2027/03/evt-7f3a.md
  ```

  ```markdown
  +++
  date = 2027-03-14
  +++

  - Hut trip in May
    - [ ] Ask the warden about the stove
    - [x] Book the train
  - The ridge path is closed until April
  ```

- **Git keeps every version.** Nothing of a pad is overwritten for good.
- **A pad that was never typed in is no record.** A day is marked in the calendar when its pad has a record.
- **They are in the bot's repository**, where [architecture.md](architecture.md) puts the Desk's structure. The server writes them through gitsheets, with the person as the author.
- **On a server that is set apart this cannot hold as it stands.** Such a server stays out of a repository the bot can write to. What that means for pads is [open](#open), and is not papered over here.
- The server reads a pad from the record each time it is opened, so a change made in the repository shows.

## Saving

- **A pad with unsaved changes shows a bar.** It has a countdown to the autosave, **Save now** and **Discard**.
- **The countdown starts again at each keystroke.** When it runs out, the pad is saved.
- **Leaving the pad saves it**: going to another pad or screen, or closing the page.
- **Discard returns the pad to its last saved text.** What was discarded is kept on that device, to copy from, as unsaved text is after a [lost lock](#one-device-at-a-time).
- **A save is a commit.** Each save, by the countdown or by hand, is one commit in the repository, with the person as its author. Saved text is in no second place between commits: what is saved is what the repository has, and what the bot would read.
- **A save is the whole body**, with the version it was based on. The server refuses one based on an older version, and changes nothing. The page then does as it does when it loses the lock.
- A save with nothing changed is no commit.
- A saved change is a notice in the feed that names the pad and carries no words, as every notice does.

## One device at a time

A pad is edited on one device at a time. There is no merging of two edits.

- **Opening a pad to edit takes its lock.** The lock names the device that holds it.
- **It renews while the editor is in use**, and ends by itself a short time after the last keystroke, or when the page goes away.
- **Every other device and tab shows the pad read-only**, and says which device holds it. What is saved there shows as it is saved.
- **Another device may take over** once the lock has ended, or at once with **Edit here**.
- **The first device is told that it lost the lock.** Its editor becomes read-only and says where the pad is edited now.
- **What it had typed and not saved is not lost.** The page keeps that text on its own device and shows it beside the pad as it now stands, to copy from. Nothing is put back into the pad by itself. The person discards it when they are done with it.
- **The lock is held by the server and is not structure.** It is gone after a restart, and nobody acts on it.

## The bot and the pads

**Typing in a pad never wakes the bot.**

- A change to a pad is **no check item**, puts **no line in the wake file**, and is **never pushed**.
- Its notice in the feed is for open pages. The heartbeat script passes over it, as it does for a title the person changed.
- It moves no thread, makes nothing unread, and is not in the number of what needs the person.
- **This is an exception to a rule of the architecture**, which makes a structure change by the person a check item. [What this changes](#what-this-changes-in-the-other-specs) says where.

**The bot reads pads in two cases only**: when the person tells it to, and inside a routine the person has named for it.

- **It reads them as what they are: records in its repository**, with the tools it reads any record with. No command of the Desk is in between.
- **No recall names the pad sheets.** The kit puts a sheet's rows in front of the bot only where a recall says so, and the skill adds none for pads. So a cold start, a cycle's end and a check item bring none of them.
- The deployment's rule card says that pads are read on the person's word and not otherwise. This is a rule for an honest bot and no boundary: the files are in its repository.

**The bot does not write into a pad by itself.** It is the person's space.

- **The bot may add lines to a pad only when the person asks for that pad**, in words.
- **Its lines are marked as the bot's**, so the person always sees which words are not their own.
- It adds lines. It does not change or remove what the person wrote.
- Nothing the Desk or the bot computes lands in a pad.

## Send to the bot

The one way a note reaches the bot without being asked for.

- **The person selects lines and sends them.** It starts a new thread, or posts into a thread the person picks.
- **The lines arrive quoted, in a message from the person.** It is a message like any other: it wakes the bot, has its stages and can be answered.
- **Each line keeps what it was.** One sent as an open todo arrives marked as an open todo, a done one as done, a bullet as a bullet. The item the bot gets says so for each line, and says which pad they are from: the day, or the event.
- So the two of them can decide in the thread whether a todo becomes something more. Sending decides nothing by itself.
- **The pad keeps the lines.** Nothing is moved out of it.
- **Each sent line gets a quiet mark that leads to the thread.**
- **After that the two are apart.** A later change to a sent line, checking it off included, tells the bot nothing.

## Search

- **Pads are in the Desk's search**, day pads and event pads alike.
- **What is found in a pad is marked as a pad**, with its day or its event, and leads to that pad.

## Open todos

- **An open todo stays in its pad.** It is not in Needs you, on no list the bot orders, and in no count.
- **A view of its own lists the open todos of all pads**, day pads and event pads alike. Each says which pad it is in and leads there.
- A todo that is checked off leaves the view.

## The calendar

The Desk comes with a Google Calendar integration of its own. The server reads the events of the days it shows, directly. No model and no bot is in the path. This follows [Reading GitHub](architecture.md#reading-github): the server alone talks to the service, and only reads.

**It is off until it is configured.** It reaches outside the Desk, so the deployment turns it on (principle 10). The Desk is complete without it.

**What is read.**

- **Only what the day screen shows**, for each event:

  | Field | What it is |
  | --- | --- |
  | `id` | The event's id at Google |
  | `calendar` | Which account and calendar it is from |
  | `start` | When it begins: a time with its offset, or a date for an all-day event |
  | `end` | When it ends, the same way |
  | `all_day` | Whether it is an all-day event |
  | `title` | What it is called |

- **Nothing else is asked for or kept**: no attendees, no descriptions, no places, no links. More is added only when the person asks.
- **The scope is read-only.** A credential that could write is not needed, and the server never uses one to write.
- **No calendar is ever written to in this version**: no event is made, changed, answered or deleted.
- **Several accounts and calendars are merged** into one list for the day, in the order of their start, all-day events first. Each event says which account and calendar it is from.

**The settings.**

- **Which Google accounts, for each which calendars, and for each account a credential.**
- **The credential is named by a setting, one for each account**, in the manner of `DESK_GITHUB_TOKEN_FILES`: the path of a credential file, or of a source of tokens. Exactly what is handed over, and how it is renewed, is [open](#open).
- **Whose a credential is comes from the setting alone**, and never from the name of its file.
- **The credential is the server's.** It goes to Google's own addresses and nowhere else: not to the page, not to the bot, not into the log or an error. A redirect to any other address is not followed.
- **Nothing is shared between accounts**: each has its own credential, its own pace and pauses, its own memory of what it was refused, and its own earlier answers.

**The bot sets it up.** There is no Desk without a bot (principle 13), so this is the only way the integration is configured.

- **A step of the skill, in the manner of `install`, writes these settings.** It reuses the application the deployment's own Google tooling is registered as, and nothing more of that tooling: not its sign-ins, and not its tokens.
- **The Desk gets a sign-in of its own, which can only read calendars.** For each account the step prints a sign-in link that asks Google for read-only calendar access and for nothing else. The person opens it and allows it once. What comes back is kept for the Desk alone, in the file the setting names, and the server trades it for short-lived access itself.
- **So the Desk never holds a credential that can write**, or one that reaches mail, files or anything but calendars, whatever the deployment's own tooling is allowed to do.
- It lists the accounts and their calendars it finds, and the person says which to show. It prints what it wrote, and never any part of a credential.
- **The server does not read another tool's credential store by itself at run time.** It reads only what a setting names. Where a setting names a file or a source that the deployment's Google tooling keeps, that is the deployment's choice, made in the settings and in sight.
- **On a server that is set apart, the step prints the settings and the person puts them in place**, as for every other setting of such a server. The bot must not be able to change what the server reads.
- The step is run again to add or drop an account or a calendar. It changes nothing at Google.

**The mirror.**

- **The server keeps the latest answer for each day, as a mirror**, with when it was read. It is in the conversation store. Nothing in it is changed by hand.
- **The server's own poll fills it.** The bot tells it nothing and is told nothing: a change of an event is no check item and wakes nothing.
- **When the mirror of a day is stale, the screen says since when**: as of 3 h ago.
- **What is not whole is not said.** A day for which one account could not be read keeps what it had for that account, with its age, and is not shown as complete.
- A change is a notice in the feed that names the day and carries no words. The page then asks for that day.
- An event title is never pushed and never reaches a push service.

**Pace**, in the manner of the GitHub reader.

- **Only days that matter are asked for again**: the day that is open on a page, and a set range around today. How often and how wide is [open](#open).
- **Each request names the version it has**, so one that finds nothing new is cheap. Where Google offers a way to ask only for what changed since the last answer, the server uses it.
- **Requests go one after another for each account**, under a fixed limit in a minute, whatever is due.
- **The server stops for as long as Google says** when it is refused for asking too much, and keeps well under the account's limit, because the credential may have other uses.
- A past day is asked for again only when the person opens it.

**When a credential no longer works.**

- **A refused or expired credential stops only its own account.** The others go on. No other credential stands in for it.
- **The skill's `status` and the health answer say how each account does**, by its account, in one sentence: read, refused, expired, not reachable. Neither shows any part of a credential.
- The day screen says which account could not be read, and shows what the mirror has with its age.

**Without it.** With the integration off, the day screen has no events section. The pad, the calendar to move by and the marks work all the same. Pads of events that were made before stay records.

**Other calendar services** are out of scope for the first version.

## What this changes in the other specs

None of these is changed yet. Each has to be, on the pull request that makes this real.

- **[architecture.md](architecture.md), *Joining the bot's loop***: the heartbeat row makes "a structure change by the person" a check item. A change to a pad is not one. The row has to say so.
- **[architecture.md](architecture.md), *Stores***: the list of what structure is gains pads. A save is one commit, which is the "one commit per change" of that section. Decision 0001 kept messages out of git because "a commit for each would bury the repository's history and make every sync slower". The countdown is what keeps the commits of a pad few, so its length matters.
- **[architecture.md](architecture.md), *Joining the bot's loop***: the Desk still adds no extension point of its own. The calendar is read by the server and joins the loop nowhere, and the table there needs no row for it.
- **[architecture.md](architecture.md), *Extensions* and a section beside *Reading GitHub***: the calendar is a second outside service the server itself reads. It needs a section of its own there, and a row in the table of extensions that says it is off by default, as principle 10 asks of everything that reaches outside.
- **The README's table of settings and the skill**: the settings for accounts, calendars and credentials, the setup step, and the `status` row.
- **[model.md](model.md)**: a section for the pad, the day screen and the view of open todos, a word on how the day screen stands to the daily list, and pads in what *Search* finds.
- **[principles.md](principles.md)**: principle 1 says anything can start as a message. A pad is a second place to start, and one that is no conversation. The principle has to say that a pad is the person's alone, or stay as it is with the pad as the named exception.

## Open

Questions the sources do not decide.

**Where pads are kept**

- **On a server that is set apart**, which may not open the bot's repository: where are pads kept? The architecture has one answer so far, for approvals: a repository of the server's own, pushed to a branch of the bot's remote, with nothing taken back. Do pads take it? Then the bot reads a copy that can be behind, and a line the bot appends needs another way in.
- **The same question stands for efforts and streams**, which are not built either. Pads should follow what is decided there, not decide it.
- **Which branch of the bot's repository the records are on.** gitsheets writes to a ref and never to checked-out files, so records on the branch the bot has checked out leave its working tree behind.
- **Whether the body is stored exactly as the editor wrote it.** gitsheets can reformat a Markdown body on write, and a save is checked against the version it was based on.
- **A pad that is emptied again**: does its record stay, and is the day still marked?
- **Ids of events**: what is done with characters that do not fit a path, and with two calendars that use the same id.
- **Retention and export**: how long pads are kept, and how the person takes them away beyond reading the files.

**The editor**

- **How long the countdown to the autosave is.**
- **How commit messages are worded.**
- **Keys beyond the four**: moving a line up or down, collapsing a branch, and what Backspace does at the start of a line.
- **How long the lock lasts** after the last keystroke.
- **How a device is named** where the lock says who holds it. The Desk has no names for devices today.
- **How the mark of a sent line is kept.** The architecture has a record name its thread. A line has no id of its own in a plain list, so either the mark is in the line's text or lines get ids.
- **Whether lines under a selected line go with it** when it is sent.

**The bot**

- **The bot adds lines while a device holds the lock**: what happens then?
- **How a line is marked as the bot's** in a plain list.
- **Can a line become a task record directly**, without going through a thread?
- **Which routines read pads** is the person's to name. Where that is written down is not decided: the rule card, or a setting.

**The views**

- **Which screen the app opens on**, and how the day screen stands to the planned daily list and front page. The direction is a front page that is not the chat, and the Desk is still being built towards it.
- **The view of open todos**: its order, whether a todo can be checked off there, and where it opens from.

**The calendar**

- **The folder of a pad whose event moved.** Its record is in a folder by the old start. Does it move with the event, or stay, with the start in its fields saying where it belongs?
- **How each occurrence of a repeating event is told apart** in the record's id and path.
- **How often the server asks, and for which range of days.** And how old a mirror is before it is called stale: the mirror of the bot's records says so after an hour.
- **What the server needs of the application's registration** to trade the Desk's sign-in for access: it needs the application's own secret, which the setup step must hand it in a file only the server reads. Whether that file is the tooling's own or a copy is not decided.
- **What happens when Google ends the sign-in**: how the person is told, and whether the link is offered again on the day screen or only through the bot.
- **Which time zone says what day an event is on**, for an event near midnight and for a person who travels.
