# Architecture

How the Desk is built and how it joins an opsbots deployment. Principles are in [principles.md](principles.md); the things it holds are in [model.md](model.md).

## Shape

One small server per bot, on the bot's host, beside the bot's repository.

```
phone or computer ──private network──▶ Desk server ──▶ conversation store (SQLite, attachments)
                                           │
                                           ├──▶ its own clone of the bot's repository (the bot's records, pads)
                                           │
                                           ├──▶ a repository of its own (approval proofs)
                                           │
                                           └──▶ wake file ──▶ the bot's loop (heartbeat, post command, due scripts)
```

- **Reach**: over the deployment's private network only. The network's identity is the sign-in. There are no accounts and no public address.
- **Client**: a web app that installs to a phone's home screen, with push notifications. Phone first; the same app at desktop widths.
- **Live updates**: the open page receives new messages, live steps and state changes as they happen. Push covers the closed page.

## Who is let in

- **Every request is identified**, the page itself and its files included. There is no anonymous route.
- **The person** is known by the identity header the private network's proxy adds. The header's name and the one identity let in are settings. A request without the header, or with another identity, is refused.
- **The bot's scripts** use a local credential: a token file only the bot's user can read, made by the server. It is refused when the request came through the proxy, so it works on the host alone.
- **The server's port binds only to a loopback address** and refuses to start on any other, because whoever can reach it directly could write the identity header themselves.
- **On the host itself, person and bot are told apart by convention and not by a boundary.** Any process on the host, the bot included, can reach the loopback address and send the identity header, so it can read and write as the person. The routes keep an honest bot from doing the wrong thing by mistake. They do not stop one that sets out to. Nothing on such a Desk may therefore count as proof that the person said it. Approvals there can only be in [plain mode](#approvals), which says so.
- **Set apart, the server has two doors.** It runs as a user of its own. Both are Unix sockets, and there is no port. The person's requests come in by one in a directory that only that user can open, where the proxy reaches it as root. The bot's come in by another, which takes the bot's credential and nothing else, whatever identity a request brings. It is beside the credential and the wake file, in a directory that belongs to the server's user and that the bot's user can read and not change, so nothing else can take its place while the server is down. Its path is fixed, and the skill's scripts take it from no setting. Approvals in separate mode need this, as [below](#approvals).
- **The Desk answers only at its own names.** The host names it is served at are a required setting. A request from the person that names any other host is refused, so a hostile name pointed at the proxy's address (DNS rebinding) gets nothing.
- **Another site gets nothing.** The browser says where a request started. One that started at another site or another origin is refused, reads included. So is one from a page with no origin of its own, which a browser calls `null`: that is what a [view](#views) is. There are two exceptions, below, and the views themselves. A change must also come from one of the Desk's own origins.
- **The page and an attachment may be opened from anywhere, as a tab of their own.** That means a `GET` the browser marks as a navigation of a whole tab. It does not cover a frame, a picture or script in another page, a request by a script, or any other route under `/api`.
  - *Why it is needed*: the browser's word for where a request started is not always right about the person's own tap. Android can hand a new window from one window or app to another. Chrome then no longer knows who asked and reports another site.
  - *Why it is safe*: opening an attachment changes nothing, and the site that led there cannot read what opened. Its address holds a random id, so a site cannot guess one. The answer can run nothing: it allows no script, its type is never one a browser executes and may not be guessed, and all but a PDF open in a sandbox with an origin of their own. A PDF is left out of the sandbox because the browser's viewer does not open in one.
- **Each route names who may use it.** A route that names nobody lets nobody in.
- **A change needs the app's own request header.** The network signs in the browser and not the page, so without this another site open in the same browser could write to the Desk.
- **Development mode** lets local requests in as the person. It is off by default, says so loudly at start, cannot be combined with an allowed identity, and refuses to run inside a unit the kit renders.

## Views

HTML that the bot made is shown as what it is: an attached HTML file at `/views/<attachment id>/`, and each file of a page at `/pages/<page id>/<path>`. **What is in a view is untrusted.** The bot repeats what others wrote, and a view may run scripts. It must never be able to act as the person.

- **A view has no origin of its own.** Every answer carries `Content-Security-Policy: sandbox`, which allows scripts, forms, popups, dialogs and downloads, and neither the same origin nor navigation of the window above. So the document is apart from the Desk in the viewer's frame and in a tab of its own alike. The frame has the same `sandbox` attribute.
- **It reaches nothing but its own files.** The same policy lets scripts, styles, pictures, fonts and media come from that view's own address, `data:` and `blob:`, inline ones included. It allows no connection (`connect-src`), no form target, no frame inside it and no `<base>`. A page cannot even fetch its own files: its data has to be in a script.
- **The Desk refuses it all the same.** A browser reports a request from a view as another site's, with the origin `null`. Every route under `/api` refuses both, as *Who is let in* says. So does the page. This does not depend on the policy above.
- **A view route serves files and nothing else.** It answers only `GET` and `HEAD`, changes nothing, and is outside `/api`.
- **The guard lets a view's own requests through to view routes.** They look like another site's, and a browser does not say which. So another site that knew the address could load a file from it. The address holds a random id, no answer names where it was led from (`Referrer-Policy: no-referrer`), and only the Desk may put a view in a frame (`frame-ancestors`). A site with an origin of its own that asks to read one is refused.
- **Who may open one** is who may read the thread, as for an attachment.
- **What a view can still do** is show things, open windows, and lead its own frame or tab elsewhere. It knows only what is in it, so that is all it could give away. Inside the viewer its frame can be led only to the Desk, and the Desk shows nothing there but views.
- A file whose type no browser shows in a sandbox, such as a PDF, is a download. Types come from the name and are never guessed (`nosniff`). There is no listing of a folder.
- **The raw file stays a download.** At its own address under `/api`, HTML and SVG are only ever offered to be saved.
- **Views are outside the installed app's scope**, which is `/chat`. Android and iOS open an address in the scope in the app's own window, in place of the app, even when the link asks for a new one. One outside it opens beside the app. So every screen of the app has its address under `/chat`. The [front page](model.md#the-front-page) is at `/chat` itself, which is where the installed app starts.

## Live updates

- The server keeps an ordered log of changes, written in the same transaction as the change. An entry says **what** changed (the type, the thread, the message, when) and never carries content. The page asks for what it needs.
- **The feed is one address with two forms.** A client that asks for an event stream gets one. Any other gets JSON, held for up to 25 seconds when there is nothing new. Both use the same log and the same cursors, and a client must work with either answer.
- The page follows the feed, and so does the bot's heartbeat script, which asks once at each check whether anything came.
- **Steps of work are held to about one notice a second for each work.** The store takes in every step at once. A notice for a step takes the place of the earlier one for the same message, so a long run of them pushes nothing else out of the log. A start, an end and a change of state have a notice of another type, and the page asks for the thread list only then.
- Access is checked again before every answer, however long the request was held.
- Each open page reads the log at its own pace. A change only wakes it.
- A page is told where the log stands when it connects, and resumes from the last entry it saw. When that entry is no longer kept, or the store was restored from a backup, the server sends `reset` and the page reloads everything.
- The page reconnects by itself, whatever ended the stream.
- **A thread that comes back from the archive does so in the transaction of what brought it back**, a message or an answer, so no list can show the one without the other. The page sends where the log stood when the person chose to archive, and the server refuses (`new_messages`) when a message landed in the thread since. So nothing is archived, and marked read, that was not there to be seen.
- **The log keeps at least the last 5,000 changes.** A page further behind than that gets a `reset`.
- **Held requests are capped, the person's and the bot's apart**: 20 for the person, 4 for the bot. One more is answered 429 with a time to try again. Only a request that is held counts, a stream or a JSON request that waits. A question that is answered at once is never refused for this, so open pages can never keep the bot from hearing. A heartbeat script that is refused by the feed all the same reads the messages directly.
- Each side keeps this in one module.
- **Every answer that lands is pushed, whatever pages are open.** The server cannot tell a page that is looked at from one left open behind another, so an open page holds back nothing. The device decides: the notification makes itself known unless that very thread is on screen and in use. A step is never pushed.
- **A notification is tagged with its thread**, so a newer one takes the place of the older. It carries the message it tells of and where that landed in the log. One about the Desk itself, such as a failed check, has a tag of its own and is never cleared by reading.
- **What was read is cleared from the device by its page.** The page does so when it marks the open thread read, each time it has a new list, and when it starts, is shown again or gets the focus. The list names every thread with something unread and says how far the log went when it was made, so a notification newer than the list is left alone.
  - The page says what is read, and the worker closes what is about it. The worker shows and closes one after the other: Chrome can lose a notification when the list of them is asked for while it is on its way to the screen.
  - **A device whose page is not running keeps its notification until the Desk is opened there.** Only a push could reach it, and a phone does not allow a push that shows nothing. So reading on one device sends nothing to the others. An open page on another device hears of it from the feed.
- **Every try of a push leaves a line in the log** with its outcome: sent, refused and tried again, failed with its status, gone and the device removed, given up because the server stopped, or no device to tell. A line names the push service and a short mark for the device, and never what was said or in which thread.
- **Push is separate.** A push message travels through the browser vendor's push service, so it is the one thing that leaves the private network. It is encrypted for the person's own browser, and it is sent only to a device where the person turned it on. A device that belongs to an identity the Desk no longer lets in is sent nothing. A refused push is tried again for over a minute, and a device is forgotten only when it stays gone through every try: a push service can call a new subscription gone and take it a moment later.

## What is painted before the page

- **The first paint has the device's scheme.** The document says it follows light and dark before any stylesheet, and the page color is on the root element. So an empty page, a slow start and the space around a changing layout are dark on a dark device.
- **The installed app's own start color is the dark one for everyone.** A manifest has one color and no scheme. A dark moment on a light device is milder than a white one on a dark device.

## Links to other threads

[model.md](model.md#links-to-other-threads) says what the person sees.

- **Only the words are kept.** One module of the server finds the names in them, and the page uses the same one. So there is no table, and a thread that is renamed or archived needs no change anywhere.
- **The page asks for the threads that the open thread names**, in one request: for each its title, icon, how much is unread, what needs the person, and whether it is archived. Of the messages that are named it says which are there. A thread that does not exist is left out, and that is how the page knows. It asks again when something is said in the open thread, and while it names any, when the thread list changes.
- **The page alone decides that an address is one of the Desk's own**, by its origin.
- Where the server puts words in a place without links, it puts the title in itself.

## Reading GitHub

[model.md](model.md#references) says what the person sees. The server alone talks to GitHub, and only reads. The one exception is a [merge the person taps for](#merging-a-pull-request).

- **The token is a setting of the server.** It goes into one request header to one address, and nowhere else: not to the page, not to the bot, not into the log or an error. A redirect to any other address is not followed.
- **There can be one for each owner**, because a fine-grained token is for the repositories of one account or organization. A setting pairs each owner, or one repository, with the file of its token, and one can be the default. A repository's own token goes before its owner's, and that before the default. Whose a token is comes from the setting alone, and never from the name of its file. A repository for which there is none is shown without its state.
- **Nothing is shared between tokens**: each has its own limit, pace and pauses, its own memory of what it was refused, and its own earlier answers. Each answer is kept with a mark of its token, which is a hash, and is not used with any other. The same token for two owners counts as one.
- **A token follows a repository only to where it is the one to use.** A repository that went to another owner is not followed with the old owner's token. GitHub can name the new place by a number, which does not say whose it is, so that is followed only when one token is for everything.
- **A file that is no use stops only its own owner.** The default does not stand in for it. The health answer says how each token does, by its owner, without a repository's name.
- **Without a token nothing is asked.** References are kept all the same, and are read once there is one.
- **An item is found when a message is stored**, with the same reading of Markdown that the page does, so both agree on what is code. A store from before this looks through its latest 2,000 messages with such an address once, when it moves up.
- **The pull requests a step for the person leads to are found with it**, by its link and the addresses in its lines. They count as named by the step's message, after those in its text and within the same 20, and get no card of their own. The steps of a store from before this are looked through once, the same way.
- **One item is one row, and that row is the one place for how it stands**, however many threads name it. The look each minute, a merge the person tapped for and a request for the details all write there, and every card, list and link reads there. The page does the same with one copy of its own for all chats.
  - **A change is told to every thread that names the item**, in the act that writes it, so each open page hears of it at once.
  - **An older answer never replaces a newer one.** Each question to GitHub is numbered before it is asked, and an answer whose number is lower than that of what is kept is dropped. What was merged stays merged, whatever arrives.
  - **A merge is written from GitHub's answer to it, at once.** Reading the pull request again only adds to that. Two rows can be one pull request, when it was named by an older name of its repository too, and the merge is written to both.
- **An item is asked for once.** A pull request and an issue of a repository share their numbers, so the row says which it is, and GitHub's word replaces what the address said.
- **Only what is open is asked for again**: each minute for 15 minutes after a mention or a change, then every 5 minutes, and every 30 once neither came for a day. While one of its checks runs, it is asked for each minute. So it is, once, when GitHub has just begun to work out whether it can be merged. What has ended, or cannot be found, is asked for again when it is named again, or when the person opens a thread that names it, at most every 10 minutes. What was merged stays merged, and is asked for again only for its details.
- **The details come with the same answers** and cost no request of their own: the description, up to 20,000 characters, the author, the branches, the labels and the size. Only a route for the person gives them, and it asks GitHub when what is kept is older than a minute, within the same limits. They are kept with the answers they came in, and a change of them alone is no notice.
- **Each request names the version it has** (`If-None-Match`), and one that finds nothing new costs nothing of GitHub's limit. Whether it has conflicts comes with the pull request itself. An open pull request takes four: itself, its check runs or its workflow runs, its commit statuses and its reviews. An issue takes one.
- **A fine-grained token can read pull requests, issues, commit statuses and Actions, and cannot read check runs of a private repository**, because GitHub has no such permission for it. Where check runs are refused, the Desk reads the workflow runs of the same commit instead. It remembers that for the repository until it restarts, and tries check runs again once a day. Where both are refused the checks are not known, and both are tried again after an hour. The health answer says in one sentence which of these was seen, and names no repository.
- **Of a workflow's runs for a commit, the latest counts**, one for each event that started it, as each has check runs of its own. Skipped and neutral runs neither pass nor fail. One that waits for someone's approval is pending, because nothing has failed. Cancelled, timed out and every other ending is a failure.
- **Checks that an app reports only as check runs are missing on such a repository.** The Desk cannot know that they are there.
- **Requests go one after another, at most 60 in a minute with one token**, whatever is due. The Desk stops until GitHub's limit starts over when less than a tenth of it is left, because the token may have other uses, and for as long as GitHub says when it is refused.
- **What is not whole is not said.** Checks that cannot all be read are not called passing.
- **The single checks come with the same answers**, and cost no request of their own: the name of a check run, a workflow or a commit status, its state and its page. The jobs of a workflow would cost one for each run, so they are left out. An item has 30 at most, the most pressing first, and the number of all. They are kept only with the answers they came in, so they go when the pull request ends. What cannot be seen is taken out of a name, and an address that is not a web page is left out.
- **A worker's items are followed the same way.** They are the same rows, and the thread they are in is the worker's.
- **The pull request of a worker's branch is looked for** where the bot or the hook [said the branch](#work), with the token of that repository. The Desk asks for the pull requests from that branch of the repository itself, and not of a fork. It takes the open one, or else the one that was merged last since the worker started. It asks as often as for an open item, once more at the worker's end, and for 30 minutes after that. Once it found one, it stops. Where there is no token for the repository, it never asks.
- A change is one notice for each thread that names the item. The page then asks for how the items of that thread stand.
- Only `github.com` is recognized. A GitHub Enterprise server would need its host known to the page too, and is left for when someone needs it.

### Merging a pull request

[model.md](model.md#merging-it-from-the-card) says what the person sees. This is the only place where the Desk changes something at GitHub, and one request does it. There are two routes to it, one for a step and one for a pull request that a message names, and one function behind both that makes every check below.

- **Only the person can ask for it.** The route is for the person's access alone, past the same guards on identity, origin and header as every change. The gateway refuses the bot's credential before the route runs, also when it comes with the person's identity, and the bot's own socket refuses everyone else. No script of the skill names the route.
  - In development mode nobody is identified, so there is no merging.
  - In `separate` mode it is refused while the server is not out of the bot's reach, as [approvals](#approvals) are.
  - **How strong this is follows from how the server runs**, as with approvals. Where the server runs as the same user of the operating system as the bot, or where any local process can present the person's identity to the server, "only the person" is a rule and not a barrier. The bot could open the token's file, or ask as the person. These help, the strongest first:
    1. The bot and the server as separate users, with approvals in `separate` mode.
    2. The bot on a GitHub account of its own, without the right to merge in the repositories that matter.
    3. Rules on the important branches that require a review, with no way around them for administrators.
    4. A fine-grained token for selected repositories, with Contents alone and a short life.
- **The tokens are a setting of their own.** It pairs an owner or one repository with a file, and has no default, so each owner is named. The repository's own goes before its owner's. The same file or the same token for reading and for merging is refused.
- **A token's file is opened at the moment of a merge and at no other.** The token goes into that one request and is kept nowhere. The file must be closed to everybody but the server's user. A redirect is not followed. GitHub's message is shown with every token taken out of it.
- **What the person looked at is kept with the step**, as the latest commit and the branch it goes into. So it is the same after a reload and on every device.
  - Only a route for the person writes it. The page sends what the card first shows, once and while the page is in sight. That is kept only when there is nothing yet. Anything newer replaces it only when the person tapped to say that they looked.
  - A merge names the commit and the branch. The server refuses it unless they are what is kept and what GitHub has now. A page that was refreshed in silence therefore cannot send something newer in the person's name.
  - A button that takes the place of another takes no tap for a second, because that tap may have been meant for the one before. On a message's card it waits so from the start, because a message can land under a finger.
  - For the card of a message the same is kept with the item, and counts for all its cards. That card has to have been in sight itself, because it can be far up in a chat.
- **How it stands is read again first**, with the token for reading. The server then refuses another commit or branch, what GitHub would not merge, and everything that speaks against it and that the page did not name to the person. While GitHub works it out, it looks three times, a second apart.
- **The request names the commit and the method `merge`.** So GitHub refuses as well when a commit came in between.
- **GitHub's request cannot name the branch.** One that changes between the Desk's last look and the merge, which is less than a second as a rule, is not caught. The Desk asks for the branch once more after the merge, and the step says so when it was another one.
- **A commit without a check is not the same as a repository without one.** GitHub has no answer for whether a check is still to come. So when a commit has none, the Desk asks three things: whether any workflow ever ran in the repository, and whether the commit the pull request is based on has a check run or a status. Only three times no means that the repository has no checks, and then nothing is said. A yes, or one that cannot be read, speaks against the merge. It is asked only where the person can merge.
  - A single check that is missing while others passed is not noticed. Only a rule on the branch that requires it helps there.
- **All that could stop the answer on the step is looked at before the merge**, so a merge is not left without one. If the bot takes the step back meanwhile, it stays withdrawn, and the pull request is merged.
- **Two taps at once on a step or a card are one merge.** One on each, for the same pull request, go one after the other, and the second finds it merged. A step that is done is returned as it is, and GitHub is not asked. There are at most 10 merges in a minute. A stop of the server waits for one under way.
- **After any other answer than a yes it is read once more**, because a merge can succeed while its answer is lost. What was merged stays merged: an older answer about it that arrives later is dropped.
- **Each merge is in the server's log**, before it is asked for and with what came of it: the step or the item, the repository, the number, the commit, the branch, what it was merged over, and the identity the request came with. This is the one place where the log names a repository. On a step the same is kept with its answer. Neither ever has a token in it.
- The health answer says whose tokens can merge and what is wrong with their files, without opening them.
- GitHub's merge endpoint serves neither stacked pull requests nor a merge queue. Those are merged at GitHub.

## Reading Google Calendar

[pads.md](pads.md#the-calendar) says what the person sees and how it is set up. It is an extension, off until an account is set. The server alone reads events from Google, and only reads.

- **The sign-in is the Desk's own**, one for each account, for two scopes and no other: `calendar.calendarlist.readonly` and `calendar.events.readonly`. They are the narrowest that let the setup step list the calendars and the server read events. The step refuses a sign-in that has less or more.
- **It comes back by the loopback address**, which Google allows for a desktop application on any port. The step prints the link, and the person pastes the address at `127.0.0.1` that their browser ended at, which need not load. On the host itself the step can wait for the browser. The link carries a proof (PKCE) and a state, so a code is worth nothing without the file the step kept. The server has no route for any of it.
- **A setting names each file**: the application's id and secret in one, and the refresh token of an account in one of its own. A file that other users can open is not used. Neither goes anywhere but to Google's own addresses, which no setting moves. The server trades them for access that lasts an hour, which it keeps in memory alone.
- **Nothing is shared between accounts**: each has its own pace, pauses and earlier answers, and reads on its own. The mirror of an account carries a hash of its sign-in, its calendars and the time zone, and is dropped when one of them is another.
- **A file that is no use, or a sign-in Google refuses or has ended, stops only its account.** The health answer says for each account how it does, when it was last read and what last went wrong.
- **For what is a meeting** the reader also asks whether an event has other attendees, whether the person declined it, what type Google gives it, and its join link, as [pads.md](pads.md#the-calendar) says. Of an attendee it asks only whether they are the person or a room, and how they answered, so no name and no address of one reaches the server. The two scopes above allow all of that, so no sign-in has to be made again.
- **A day is asked for by itself**, from each calendar: with every occurrence of what repeats as an event of its own, and with what was cancelled. Google is told which fields to send. It is asked for more than a day around it, because an all-day event in another zone begins at another time, and what is not on the day is left out.
- **Each request names the version it has** (`If-None-Match`). Google's sync tokens are not used, since they cannot go together with a range of time. A day that takes several pages is read whole each time.
- **The open day is asked for every 5 minutes, today and the next 7 days every 30**, and any other day only when it is opened. A day is open while a page asked for it in the last 5 minutes, and a page that shows one asks every 4.
- **At most 60 requests in a minute for an account**, one after another. When Google refuses for too much it stops for as long as Google says, or else for 1 minute, then 2, and so on up to 30. It tries a refused sign-in again every 30 minutes.
- **The mirror is two tables of the conversation store**: for each day and account how the reading went, and its events. They are replaced in one step. A calendar that is not found keeps what it had, and the day is then not whole.
- A change is a notice with the day and nothing else (`calendar.day`). The heartbeat script passes over it, and it is never pushed. The route for a day is for the person alone, and the bot is refused.
- **The pads of events follow what is read**: each time a day was read, the server compares its events with the [pads there are](pads.md#an-event-pad) and writes a new start, a new title or that one was cancelled. What cannot be written then, because pads are off, is tried again when they are on.

## Stack

The house styles, with nothing added that they do not need.

| Part | Choice |
| --- | --- |
| Server | Bun, Fastify 5, TypeScript. Bun runs the source; there is no build step. |
| Client | Bun, Vite, React 19, Tailwind CSS v4, React Router v7. The design's colors, sizes and spacing are the Tailwind theme tokens. |
| Conversation store | Bun's built-in SQLite driver, used only inside one store module. |
| The server's records in git | The gitsheets library, in process, used only inside one module. |
| Live updates | Server-sent events. |
| Sign-in | The private network's identity headers, with the server bound to localhost behind the network's own proxy. |
| Running it | From a git checkout, under a service unit the kit renders. No container. |
| Loop-side scripts | Dependency-free Node scripts, as the kit's own are, since they run in the bot's loop and not in the app. |
| Checks and releases | The house CI and release flow: a pull request from `develop` into `main`, and one tag for the app and the skill. |

## Stores

Decisions [0001](decisions/0001-two-stores.md) and [0002](decisions/0002-the-bot-keeps-structure.md). The shapes of the records are in [contracts.md](contracts.md).

**Who writes what.**

| What | Where it is kept | Who writes it |
| --- | --- | --- |
| Tasks, projects, streams, daily lists | The bot's own sheets, in its repository, which the deployment maps to the [contracts](contracts.md) | The bot, with its own tools, and the server, for what the person does on the Desk, as [below](#the-bots-records). Built for tasks. The others are planned |
| [Pads](pads.md) | A [branch of their own](pads.md#where-pads-are-kept) in the bot's repository | The server, with the person as the author. The bot adds lines through the server |
| Approval proofs | A repository of the server's own | The server, on a request with the person's identity |
| Conversation | One SQLite file beside the server | The server |

- **The server reads and writes the bot's records**, through gitsheets, as [below](#the-bots-records). What the person does to one is written at once, and nothing waits for a turn of the bot (principle 15). There is no mirror of them, but for the [tasks of a deployment that has not mapped its sheet](#records-of-the-bots-own).
- **Pads are the model for the rest**: the server commits to the bot's repository for the person, and never touches the bot's checked-out files. Pads keep their own branch. The other records are on the bot's own branch, because the bot works with them itself.
- **A Desk that cannot reach the bot's repository is out of scope**, but for the chat. What it needs is a remote of that repository that it can pull from and push to.
- **Approval proofs are the one exception.** They are kept in a repository of the server's own, because a yes only counts if the bot cannot write it.
- **Conversation**: one SQLite file beside the server: threads, what each setter called them, which are archived and which the bot started, messages and their stages, cards, asks and decisions with their answers, steps for the person with their answers and checks, what the bot owes, each nudge of it and the workers at it, which threads the bot said are done and what the person said to that, which records cards are the face of, what the bot last told of its records, which thread each belongs to, how the pull requests and issues that were named stand, approval requests as they were asked, the log of the approval records the server wrote, live steps, read marks, what the bot is doing, its work, the mirror of the person's calendars, push subscriptions. Attachments are files next to it.
- **The rule between them**: the conversation store never holds a fact the bot must act on. A thread names its record by id, and the record names its thread.
- **Integrity of the conversation store**: one server process is its only writer; it sits on a local disk, never a network one; it runs with write-ahead logging and full synchronous writes. The server runs the store's own integrity check nightly and lands the result on the Desk; a failure is a breaker. Until the Desk has breakers, a failure is a notice at the top of the thread list and a push.
- **A failed night is never silent.** Each part of the night's work is tried whatever became of the part before: tidying up, the check, the backup, recording the results. A result that cannot be recorded is itself a failure. It is pushed all the same, and the page says the last check could not be recorded for as long as the server can answer at all. A night that was missed or not recorded is made up soon after the next start.
- **Attachments**: a file is accepted by its size and its type, and an image or PDF must be what its name says. On disk it is named by the Desk and never by the sender. It is served with its own content type and no permission to run anything; a type a browser could execute is only ever offered as a download. What shows HTML is a [view](#views), at another address.
- **Pages**: the bot sends a whole folder in one request: a line of JSON that lists the files, then their bytes in that order. Each file is kept as an attachment is, under a name of the Desk's own, and the store says which path of which page it is. A path in a request is only looked up there and is never a path on disk. The page is recorded in one step after its last byte is written, so it is whole or absent. Paths that lead out of the folder or hold characters that cannot be seen are refused.
- **Reading an attachment does not need another window.** The page fetches a text file with its own request and shows it over the thread, as [model.md](model.md) says. Markdown goes through the same path as a message's words, below.
- **Words are never trusted, whoever wrote them.** The bot repeats what others wrote, so a message and a file can hold anything.
  - A parser with HTML turned off reads Markdown into a tree, and React makes each element from a fixed list. No HTML is ever made or taken in, so there is nothing to sanitize. An element that is not on the list cannot appear.
  - A text that is no Markdown, such as those of a card, is read for code and for the names of threads alone, by one component for all of them.
  - Links are held to `http`, `https` and `mailto` by what the address is after it is decoded. They open without an opener and without saying where they came from.
  - No picture is loaded for what was written. Asking another host for one would tell it that the words were read. The page's content policy forbids it as well.
  - Text made to be slow or deeply nested is bounded: how deep elements may stand, and how long a run of words is read for marks.
- **Uploads that are never sent** are removed by the nightly work once they are 24 hours old. What a cut-off upload left behind is removed at the next start, and so is a file no attachment or page names.
- **Attachments and pages have a total limit**, a setting, beside the limit for one file. At the limit a new upload is refused with a message that says so. Messages without files go on.
- **Files are private to the server's user**: the database and its logs, the lock, the credential, attachments and backups. The server makes its data and backup directories private when it starts, and does not start when it cannot.
- **Backup**: the bot's records and the pads are backed up with the bot's repository, and the approvals with the server's own. The conversation store is backed up through its own online backup call, never by copying the live file, to a place the deployment's host backup covers, together with the attachments and the files of pages. The server makes one each night after the integrity check when it is given a place to put them. A restore from that backup is part of the first slice's validation.
- **Swappable**: the server reaches the conversation store through one small interface. A deployment may put another database behind it; the default needs no database server.

### What is the Desk's, and what is the bot's

Principle 14 in [principles.md](principles.md) sorts every store: the Desk keeps only what serves its own workflows and state, and content that matters outside the Desk is in the bot's repository, in records with a [contract](contracts.md). The test is whether it would still matter if the Desk were replaced tomorrow.

**The Desk's own.**

| What | Why it is the Desk's |
| --- | --- |
| The conversation: threads, messages, their stages and live steps | It is the Desk's own way of talking. What was decided in it, the bot writes to its records |
| Cards and the answers on them | They are how the Desk asks and is answered. Each answer reaches the bot as an item, and what follows from it is in the bot's records |
| Attachments and pages in threads | They are parts of messages. A file that matters beyond the thread, the bot puts where it belongs |
| What is read, archived, pinned and snoozed | It is the state of the person's attention on this Desk, and means nothing without it |
| Unsaved drafts, and text that could not be saved | They are the working state of a page |
| Approval proofs, in the server's own repository | A yes is proof only while the bot cannot write it, so it cannot be in the bot's repository |
| Push subscriptions | They belong to this Desk's devices |
| The mirror of the calendar, and how the pull requests and issues that were named stand | They are copies of what an outside service holds |
| What the person did to a record, until the bot's remote has it, and then what the bot is told of it | It is the Desk's own work in hand, and its account of it. The record itself is the bot's |
| The mirror of the bot's tasks | It is there for one more release, for a deployment that has not mapped its tasks |

**In the bot's repository, by a contract.**

| What | Why it belongs there |
| --- | --- |
| Tasks | The person's things to do are worked on in every place the bot is |
| Streams | The standing parts of the person's life and work are theirs, whatever shows them |
| Projects | That a piece of work is open, when it is done and what settled it outlive the threads it was steered in |
| The daily list | The order of a day is the bot's own thinking about the person's work |
| Day notes and event pads | They are the person's own words. They are on a branch of their own, which is in the bot's repository and so conforms |

## Joining the bot's loop

The Desk uses the kit's extension points and adds none of its own.

| Extension point | What the Desk adds |
| --- | --- |
| Heartbeat script | A new message from the person, an answered ask, answered decisions, an answer on a step for them, an answer on a card that says all is done, a Done on a record, a nudge, the time that something the bot owes [waited for](#what-the-bot-owes), becomes a check item, addressed to its thread. Each [change the person made](#the-change-feed) to a record with a contract is one too, at the next check, and wakes nothing. A change to a [pad](pads.md) is the exception: it is no item, and wakes nothing. Only lines the person [sends](pads.md#send-to-the-bot) reach the bot, as a message, and the item of that has `pad`: which pad they are from, and what each line is and how deep it stands. A message it reports is marked `reading`. What the bot [owes](#what-the-bot-owes) for too long becomes one as well. |
| Cycle begin | Tells the Desk the bot is working. It runs on fast cycles too, since a message on the Desk starts one. |
| Wake file | The server appends a line when such an item arrives, so the loop wakes at once. |
| Post command | The bot posts to a thread: live steps, an answer, a card, a page. A post names the message it answers, or several. It refuses to continue a message the person stopped, as [model.md](model.md) says. It is the only way the bot says something in a conversation. |
| `new` in place of a thread | The commands that post (`post`, `ask`, `decisions`, `step`, `approval request`) take the word `new` where the thread stands, with `--title` and `--topic`, and then [start a thread](#threads-the-bot-starts) with what they post. |
| Links to other threads | `thread:<id>` in what the bot writes, or `post --thread-link`. The answer to a post names those that are not there (`unknown_threads`), and the command prints a warning. Nothing is refused for it. |
| Title command | `thread title` sets the title and the icon of a thread, and `threads` lists the recent and active threads with theirs and who set each. The server refuses a change of what the person set (`held_by_person`), and then makes none. A change by the person is a notice in the feed (`thread.named`) that the heartbeat script passes over: it is not a check item and wakes nothing. |
| Archive command | `thread archive` puts a thread out of the thread list, and `thread unarchive` moves it back. The server refuses to archive one where something is open (`still_open`). `threads` leaves archived threads out, except where something needs the person, the bot owes something or a worker is at it, so that the bot still finds those. `--archived` and `--all` list them. Archiving and its end are notices in the feed (`thread.archived`, `thread.unarchived`) that the heartbeat script passes over. |
| Mapping of the bot's sheets | `contracts` in the Desk's part of the bot's settings maps the deployment's sheets to the [contracts](contracts.md). `install`, `status` and the command `contracts` check it, as [below](#the-bots-records). |
| Record commands | For one more release, and only for a sheet that is not mapped: `records sync` tells the Desk which records of a sheet need the person. `record closed` and `record changed` say what became of one. `record link` and `record unlink` change which thread it belongs to. Each says that it goes. `records list` shows what the Desk has. None is a post. |
| Work command | `work start`, `work end`, `work list`: put a worker the bot started on a thread, say how it ended, and find what was left open after a restart. `work start --owed`, `work link` and `work unlink` say [what the bot owes](#what-the-bot-owes) that it is for, and which pull requests and which branch it has. |
| Owed command | `owed` puts a promise of the bot's on a thread, `owed done` and `owed drop` settle it, `owed wake` says when it wakes, and `owed list` is what it works down: all that is owed now, the oldest first, and apart from it what is scheduled. A post can make one (`--owes`) and settle one (`--settles`). |
| Done command | `done` says that all a thread set out to do is complete, with a card on which the person can archive it. `done withdraw` takes it back. The server refuses one where something is open (`still_open`), and a second one (`already_open`). |
| A hook of the agent's harness | Optional, and wired up by the person: sends a worker's steps, how it stands, the pull requests it reports and its branch, as [below](#work). |
| Pads commands | `pads read`, `pads list` and `pads todos` read the person's [pads](pads.md#the-bot-and-the-pads), and `pads add` adds lines of the bot's at the end of one, through the server and its lock. `pads annotate` attaches [a few facts](pads.md#annotations) to the pad of an event. None wakes anything. |
| Due script | When each thing the bot owes [wakes](#what-the-bot-owes). Planned: the next release of the day's list. |
| Wake section | Open asks, decisions and steps for the person, at every cold start. Planned: what is on today's list. |
| Cycle end | Tells the Desk the bot is idle, and that the bot's sync has pushed or is about to, so that the server pulls. Where pads are still in the bot's checkout, it pushes their branch. Planned: the bot refreshes the summary lines of the streams it touched before that. |
| Service unit | The server itself, rendered by the kit like any monitor. Beside it, a waker that follows the wake file and runs the kit's wake backstop, for when the session's own monitor is not armed. The waker also marks messages `delivered` and watches whether the loop works or sleeps, as below. |

### Stages and presence

[model.md](model.md) says what the person sees. This is where it comes from. None of it needs the model.

- **`delivered` comes from the waker.** It follows the wake file all the time, so it hears of a message about a second after it was sent, also while the bot is busy or asleep. The heartbeat script runs only at a check, when the message is already being read. A message sent while the waker is down goes from `sent` to `reading`.
- **An answer on a card goes the same way, by the id of its approval request, ask or decisions, or its own id where it is on a step for the person. So does a Not yet, by the id of its card, and a nudge, by its own id.** The wake file names it, and the waker and the heartbeat script mark it with the calls they use for messages. Its stage is kept for the answer and not for the message with the card, because a message can have several cards that are answered at different times, and a step can be answered more than once. A post names that message with `--to`, and is about the answers on it that are marked `reading`. If none is, a new post is about all of them, in case the mark was lost. One that goes on with earlier steps is then about none that came since.
- A claim of an approval marks its answer `reading` too, for the same reason.
- **`waiting` is decided by the server** when a message is delivered: the bot is believed to be working or asleep at that moment.
- **`reading` comes from the heartbeat script**, once it has printed the item. A peek marks nothing. A post in answer to a message marks it too, in case the mark was lost.
- **`read` comes from presence.** When the bot leaves `working`, or what it was at has gone stale and it starts anew, the server ends the reading of everything that was read until then, as it ends live steps. No script has to say it, and a reply after that counts as any other.
- **`working` and `idle` come from the cycle scripts.** They never hold up or fail a cycle: with the Desk down they give up within seconds and say so on stderr.
- **`asleep` comes from the waker**, which sees the kit's own sleep file, `opsbot-sleep` in the git directory. The kit writes it when the bot goes down and removes it when the next cycle begins. No script of the loop runs in between, so nothing in the loop could say it.
- **The waker also sees the kit's cycle lock.** The kit runs no end script when a check found nothing, so without this a quiet check would leave the bot shown as working.
- **What the waker repeats is not a sign of life.** It would go on seeing no lock after the bot had died. Only a change it sees, or a sleep that goes on, counts as hearing from the bot. A lock left by a process that is gone is not reported.
- **The words for what the bot is doing have two sources.** The heartbeat script reports `working` with the title of the thread it brings something new from, and with how many more there are. New means that marking it `reading` moved it on, so a message that a later check prints again gives no words. The script reads nothing but the Desk, so nothing else can get into them. All other words are the bot's own, given with the skill's `presence` command.
- The cycle begin script clears the words, so none are left from a cycle that died.
- A change of either is a change in the log like any other. It names the message, or nothing for presence, and carries no words.

A message from the person is an instruction only to the extent the deployment's rule card says the Desk's messages are. **An approval word in a message approves nothing.** Messages are conversation, and every check item says so. There is no setting that changes this. An approval is a record of its own, made from a card, as below, behind the boundary described under *Who is let in*.

**What the person sends is data in the bot's checkout, never instructions to its tools.** A downloaded attachment is saved under a name that starts with `attachment-`, in a directory of its own, so no file can take the place of one an agent reads by itself, such as `CLAUDE.md`. The original name is only printed.

### Work

[model.md](model.md#work) says what the person sees.

- **The key is the harness's own**, such as a subagent's id. An event carries the key and no thread, so what sends it needs to know nothing of the Desk.
- **An event for a key with no work does nothing, and is no error.** A harness reports every worker, and most are on no thread. Of the latest 500 such keys the server keeps the last word in memory, because the bot announces a worker a moment after it started: one that waits or has ended by then is shown so.
- **The server works out how a worker stands, and in what order things happened.** What reports runs in processes of its own, so reports can come twice, late or in another order. Each carries the time it happened at, taken before it was handed on. The server keeps the time of the last one that counted, and one that is not later changes nothing but the number of steps. A time more than five minutes ahead of the server's clock counts as five minutes ahead.

  | Reported | Open | Ended, and it may have been no end | Ended for certain |
  | --- | --- | --- | --- |
  | A step | running | running | as it is |
  | It started, or was resumed | running | running | running |
  | It was sent more | running, given more work | running, given more work | running, given more work |
  | It stopped with work of its own under way | waiting | waiting | as it is |
  | It stopped with none | finished, maybe | finished, maybe | as it is |
  | It handed back its report | finished | finished | as it is |
  | It was stopped, or died | stopped | stopped | as it is |

  A report, a stop from outside and the bot's own word are certain. That it stopped with nothing under way is not, because a harness can send it on, and neither is silence or that the harness no longer has it.
- A session of the harness can say what it still has under way, or that it is over. Open work of that session that is not among it, and waits for nothing among it, is stopped.
- **One order is not put right at once**: a wait that overtakes the resume before it is lost, and the card says running until the next report.
- **Starting and ending can be repeated.** A start with a key that is open gives back that work. One whose work ended in the same thread opens that again on its card, and in another thread it is new work. An end that says what came of it takes the place of one that does not, and an end without words changes nothing once the work has ended.
- A step is a sign that the work runs, so it ends a wait.
- **The server cannot tell what is private in a step.** It takes one line of at most 120 characters with nothing hidden in it, and keeps only the last. What is in the line is up to what sends it. That must send the tool's name and a short target, and never what a tool gave back, what is in a file, the environment or a secret. It leaves the target out for the tools on a list of its own.
- **The hook template is such a sender**, for Claude Code. It makes a target from one known field of a few known tools and sends any other tool by name alone. It hides what follows a `=` in an assignment and what looks like a secret, before it cuts the line. It would rather hide too much. What it cannot recognize, it cannot hide: a secret that is an ordinary word can get through in a command.
- **The hook finds a worker's pull requests without the bot.** It reads the final report, the last words of each stop, and a message from a subagent to who started it, for addresses of pull requests and issues. It takes only `https://github.com/<owner>/<repository>/pull/<number>` and `/issues/<number>`, whole and with nothing after the number. Those leave, 10 at most, and no other word of the report does. The server checks each again by the same rule, and refuses anything else.
  - They count also when they come after the worker's end, or before the bot announced it.
  - One the bot took off is not put back by a later report.
- **It says the branch where it is certain.** That is the branch of the worktree an event happened in, or else of the one where the subagent writes a file, with the repository of its `origin`. It reads git's own files and runs nothing. It says none for the bot's own checkout, for the branch that `origin` has as its main one, for `main`, `master` and `develop`, for a detached head and for a remote that is not at GitHub. The harness gives a subagent that it isolates its own worktree as the directory of each event. Any other subagent has the bot's checkout there, and only the files it writes tell where it works.
- **The bot's word about the branch goes before the hook's.** The hook's later word takes the place of its first, because a worker can make its branch after it began.
- **The hook never holds up or fails a tool.** It takes the time, hands the event to a process in the background and exits 0. That process gives up on the server after two seconds. What went wrong it leaves in a file beside the bot's cursors, the last problem and how many there were, and `status` shows it.
- **Whose work is under way is read from the subagent's own transcript.** Claude Code says at a stop what the whole session has under way, and not who started it. The id of what the subagent started is in its transcript, in the result of the tool. Of that the hook sends the ids and a description, masked and cut as a step is. In a session without a terminal, a subagent does not wait for those it started in the background, so those do not count.
- The hook is in the skill as a template. `install` does not put it anywhere, because the harness's settings are the person's.
- The server looks every 10 minutes, and at its start, for work that was silent for 24 hours.

### Threads the bot starts

[model.md](model.md#a-thread-the-bot-starts) says what the person sees, and when the bot may.

- **There is no command that starts a thread and nothing else.** A thread is started by what is posted in it, so an empty one cannot be asked for. The word `new` takes the place of the thread in the commands that post, and everything after it is as always.
- **The thread and its first message are one transaction**, through the same code as any other post. So every kind of card, a file, a page and a promise work there, and a first message that is refused for any reason leaves nothing.
- **The key of the topic is required.** It is at most 100 lower-case letters, digits and `. _ : / -`. It is looked up in the same transaction. The answer for a thread that is there already is 200 with `existing: true`, its id and its title, in place of 201 with the message. Running the command again after an answer was lost is therefore safe.
- **Who started a thread is a row of its own**, with the key, the thread it grew out of and the message there. A thread without such a row was started by the person.
- The thread it grew out of is the one the bot names (`from`), and otherwise that of the latest message it answers. One that is not there is refused, and so is a message that is in another thread, because the line in that thread could not be put.
- **The line in the thread it came from is a card** on a message there, as a worker's is, and a notice that this message changed. It is no message, so the bot names nothing it answers for it.
- **`DESK_BOT_THREADS_PER_DAY`** is the limit for any 24 hours, 6 unless it is set. With 0 the bot can start none. Past it the answer is 429 `too_many_chats`, and its words name the limit, the setting and when the next one can be started. A thread that is there already is given back all the same.

### Asks

- **The bot posts one** with its own command, or several on one message as cards of a post. Both go through the rules every post does: it names the message it answers, and is refused after a stop.
- **The answer is written by the person's side only**, and then goes the way of an answered approval request: a line in the wake file, a notice of a type of its own, and a check item with the ask's id, the chosen numbers and the words. Its `reply` names the message with the card.
- It is held on the page while it can be undone, as an approval's is.
- An answer with nothing chosen and no words is refused, unless the ask allows none of its options.
- **It needs no separation of server and bot**, because nothing may be done on the strength of it that needs an approval. Its check item says so.
- A question card from before asks were kept is an ask now. Where the person wrote after it, it counts as answered in the conversation, and is not reported again.

### Decisions to confirm

[model.md](model.md#decisions-to-confirm) says what the person sees. They go the way of asks, and differ in this:

- **The bot posts them** with `decisions`, or as a card of a post, and takes them back with `decisions withdraw`.
- **The page sends only what is to be changed**, by number. The server keeps every other one. It refuses a change without words where the card offers no alternative.
- The key of the item is `desk:<thread>:decisions:<id>`. It has the numbers that are kept, and for each changed one its number, its statement, the person's words or null, and the alternative. Its text says the same in one line.
- The item says that a confirmation is never an approval to act outside the Desk.
- **They are counted with the asks** in the list of threads, so a page from before they were known has the right number.

### Steps for the person

[model.md](model.md#your-step) says what the person sees. They go the way of asks, and differ in this:

- **The bot posts one** with `step`, or several as cards of a post. `step verified` records what it found after a Done, and `step withdraw` takes the step back. Neither is a post, so neither is refused after a stop.
- **Each answer is a row and an item of its own**, with an id, because a step can be answered more than once. The key of the first item is `desk:<thread>:step:<step>`. Each later one has its number after that, as in `desk:<thread>:step:<step>:2`, because the loop drops a key it has seen.
- The item says what was answered, with the words, the text the bot asked for, and when a Later ends. It says that a Done is a report and approves nothing. Only a Done can be checked, and only once.
- **The page says when a Later ends**, as the day and the moment it begins in the person's time zone, because only the page knows the zone. The server takes the two only when they fit together.
- **Nothing happens on the server when that moment comes.** What is open is worked out from the time when it is asked. The list and the open items say when each step that was put off comes back, so an open page brings it back by its own clock.
- **What looks like a credential is refused before it is stored.** The server and the page use the same known beginnings as the [hook](#work) that masks them. Where a file is named, its name may begin like one, such as `npm_token`, and only what is long and has digits in it is refused. A secret with no known beginning gets through, so the card says never to paste one.

### What the bot owes

[model.md](model.md#owed) says what the person sees.

- **A promise and the post that makes it are one act.** A card of the kind `owed` goes on a post as any card does, and a post names those it settles. All of it is written or none: a post that names one that is settled already, or is in another thread, is refused and nothing is posted.
- **A post with nothing but such cards is refused**, because it would be an unread message that says nothing. `owed` puts one on a thread with no message, as `work start` does, under the same rule of a stop.
- Settling and dropping are no posts, so a stop refuses neither. Doing it again with the same words changes nothing. With others it is refused.
- **The message with the card can be answered by the bot**, like one with a card the person answered, so each item has a `reply` that works.
- **A nudge is a row and an item of its own**, `desk:<thread>:owed:<card>:nudge:<n>`. It is written by the person's side only, adds a line to the wake file and is a notice of a type of its own. The server refuses one within 10 minutes of the last, whatever the page shows. One of a card that was settled since is not reported.
- **Nothing happens on the server when a card becomes stale.** It is worked out from the time when it is asked, as for a step that was put off.
- **The heartbeat script asks for the stale ones at every check**, whether or not the feed has news, because nothing tells. Each gives one item, `desk:<thread>:owed:<card>:stale:<n>`, where `n` is how many times the length of time has passed. The loop drops a key it has seen, so there is one item each time, and after a long sleep only the latest. It is from the Desk and not from the person, and marks nothing as read.
- **A card that [wakes at a time](model.md#scheduled) is woken by the server.** The time is given in the Desk's time zone (`DESK_TIME_ZONE`) and kept as a moment, so a change of the clocks in between does not move it. A time that the clocks skip is as much later, and one they show twice is the first.
  - The server looks each second, by the clock, and once at its start. So a time that passed while it was down wakes then.
  - **That it woke is recorded first, in one transaction**: the time is taken away, the wake gets its number, and the thread comes back from the archive with its line. Only then is the loop told. So it wakes once, whatever happens to the server.
  - The loop is told the way a nudge tells it: a notice of a type of its own, and a line in the wake file, `owed: {id, wake: n}`. The item is `desk:<thread>:owed:<card>:wake:<n>`. It is from the Desk and has no stage. Should the server end between the two, the line is missing and the item is not: the heartbeat script asks the store, at the next check.
  - **A bot that sleeps knows the time before.** The due script prints one line for each scheduled card, the next first, and the kit ends the sleep by the first of them. It names the card by its id and quotes nothing. Where the server does not answer it fails, and the kit then does not let the bot sleep.
  - A card that is scheduled has no stale item. One that woke counts from then, and its key has the wake in it, `desk:<thread>:owed:<card>:wake:<n>:stale:<m>`, because those from before could be the same and the loop drops a key it has seen.
  - **The line in the conversation is a row of its own**, after the message that was the latest then. It is no message, so nothing can answer it and nothing counts it.
- `DESK_OWED_STALE_MINUTES` sets the length of time. The page is told it, and the server gives the bot the count, so both mean the same.
- **A link to a worker is a row of its own**, and no code reads it to settle or drop anything. It is made with the start of the work or by itself, all of those named or none. It is refused for a card in another thread (`other_thread`), one that is settled (`already_settled`) and one that is not there. One that is there already, or is gone already, changes nothing and is no error.
- A card can name its worker by the harness's key, before the work starts or after. The server makes the link when both are in the thread. Taking the link away takes the key off the card too, or the next start would bring it back. The page is not told the key.
- **Each card has the other in it**: the worker as the card shows it, and what the work is for, each with the id of the card to go to. So a change of a link, and a change of how a linked worker stands, is a notice for both messages. A step is not: it comes each second, and the page takes it from the work's own card.
- A number on each card goes up with each such change, because a link that is taken away leaves less on the card and not more, and an older copy must still be known.

### All done

[model.md](model.md#all-done) says what the person sees.

- **The card goes on a post**, as `done` or as a card of the kind `done`, so it names the message it answers and is refused after a stop. The rule that nothing is open is checked last, in the same transaction as the post. So the post that settles the last promise can carry the card, and one that also asks something is refused whole.
- **What is open is asked with the same code** as when the bot archives a thread. The two cannot differ.
- **One open card for each thread is a constraint of the table**, not only a check.
- **The server withdraws it**, in the transaction of what made it untrue, so no page can show the one without the other. Nothing tells when the day begins that a step was put off to. The card stands then, the row shows what needs the person in place of its mark, and Archive asks first.
- **Archiving answers it in the same transaction.** The page sends what it always sends to archive a thread, and there is no second route for it.
- Each answer is a notice of a type of its own and a check item with the key `desk:<thread>:done:<card>`.
  - **`not_yet`** goes the way of an ask's answer: a line in the wake file, stages, a `reply`, and the person's words or null.
  - **`archived`** is only to be heard. A message from the bot would bring the thread back. So the item has no `reply`, and `next` says that nothing is to be done. It adds no line to the wake file and has no stage: it comes with the next check. When the bot itself archived the thread there is no item.
- That a card was withdrawn by the server is no item. What withdrew it is one, or was the bot's own act.

### Records of the bot's own

[model.md](model.md#a-card-that-is-a-records-face) says what the person sees. This is the way of a deployment that has not mapped its tasks to the [task contract](contracts.md#task). It goes with the next release. With a mapping, the server reads and writes [the records themselves](#the-bots-records). What is said here of cards, of the link and of what a thread shows holds for both.

- **The bot is the bridge.** The Desk would have to know how each deployment keeps its tasks, and which of them need the person. The bot knows both.
- **The link is a row of its own**, by the id of what the card names, with the sheet and the id of the record. So another kind of card can take it without a change of its table. A sheet is a short name in lower case. An id is at most 200 plain characters without spaces or colons, so that it can stand in a key.
- **`records sync` replaces a whole sheet in one step**: at most 500 records, each once. A list that is not whole is refused, and the one before stays. A record keeps when the Desk first heard of it for as long as it stays in the list.
- **The mirror is for the page alone.** The bot acts on its records and never on what it finds there.
- **The list is composed when it is asked for**, in one place in the server, from the cards, the links and the mirror.
- `record closed` ends the card that is the record's face and takes the record out of the mirror. `record changed` gives both its new title. Either can be repeated, and does nothing for a record the Desk does not know.
- **A Done on a row is an item of its own**, with the key `desk:record:<sheet>:<id>:done:<n>`, because a record can be marked again. It wakes the loop as an answer does. It belongs to no thread, so it has no `reply`: the bot changes its record, tells the Desk of the sheet, and writes to the person only when something is wrong.
- **A note is a part of the Done until the bot has that**, and the server knows when: once `GET /api/bot/records/done` has given it out, unless that was for a peek. It goes by this and not by the mark that the Done was read, because a note that came between the two would be on an item that was printed already. A note that comes later has an id of its own and is an item of its own, `desk:record:<sheet>:<id>:done:<n>:note`, which wakes the loop as well. The Done then counts as not read until the note was, so that a telling in between is no word on it. An installed heartbeat script from before this does not print notes, and the waker's key for one is new too: both have to be installed again.
- **The link of a record to a thread is a row of its own**, by the sheet and the id, and not a part of the mirror. So it outlives a telling that leaves the record or its thread out, and can be there before the bot has told of the record. In `records sync`, a `thread` that is left out says nothing, and `null` takes the link away. A bot that fills in `null` for what it does not know would take away a link made here before it has read of it, so the skill says to leave the field out.
  - One `thread` or `message` that cannot be used is left out and named in the answer under `dropped`. The sync succeeds, because a list that is refused whole would leave the person with an old one.
  - A `message` left out with the same `thread` as before keeps the message.
- **A thread that is started from a record** comes from `POST /api/threads` with the record. The thread, its first message, the link and the note of which record it was started from are written in one transaction. That note is what the bot's item goes by: the key and the `reply` of any message, and with them `record`, `started_from_record: true` and `next`.
- **Which records a thread shows is asked of the server**, for the links and for the names in its messages together. A name counts only when the Desk knows the record, so words with a colon in them stay words. The page finds the names by the same rule.
- A notice of any of this names no thread: `records.changed` for the page, and `record.done` for the bot as well. An item that was printed is marked as read, so that the next telling counts as the bot's word on it. Where that mark was lost, one that comes an hour after the Done counts.

### The bot's records

> Built for tasks and pads, by plan [`contracts`](../plans/contracts.md). Planned: [`day-order`](../plans/day-order.md), [`streams`](../plans/streams.md) and [`projects`](../plans/projects.md) put the other contracts on it.

[contracts.md](contracts.md) says what each record holds and what each side may count on. This is how the server works on them.

**The clone.**

- **The server holds a clone of its own of the bot's remote.** It pulls it and pushes it. It never opens the bot's working checkout: not its files, not its index and not its git directory. For one more release there is [one exception](pads.md#pads-in-the-bots-own-checkout), for a Desk that names no remote and for its first start with one.
- **The clone is the server's.** Its settings and its hooks are the server's own, and it takes none from what it pulls. So what the bot commits is data there and runs nothing. It is bare, so no file of the repository is ever a file on disk. It is in the data directory, for the server's user alone.
- **The remote is an `https` address.** A path on this host is refused, because git would run that repository's hooks as the server's user when it pushes.
- **The credential is in a file**, which a setting names. It is read each time it is needed and goes to that remote alone. It is in no log, no error, no answer and no argument of a program.
- **It pulls** when the bot's cycle ends, which the cycle end script says, after each write, and every two minutes besides. The kit pushes after that script has run, so the server looks again a few times in the minute after it, and when the waker sees the cycle's lock go.
- The health answer and `status` say when the clone was last pulled and pushed, what last went wrong, and how much is not pushed yet.

**Reading.**

- **The mapping is read from the bot's repository as it is committed**, by the server and by the skill alike.
- **A record is read as it is committed**, through gitsheets, when it is asked for. The server keeps no copy beyond what it holds in memory for one commit.
- What is read of a record is what its contract names. A record that does not fit the contract is left out, and `status` says how many there are. So is one that is a link, or whose own fields say that it belongs in another place.
- **No expression of a sheet's definition is run.** gitsheets takes code in a path, a sort rule and a check. A definition with any of it does not fit.

**Writing.**

- **One commit for each act of the person's**, through gitsheets, with the person as its author and the Desk as its committer. Then the server pushes.
- **The act is done once it is committed.** The page shows it at once. It is kept in the conversation store until the remote has it, so it outlives a restart and the clone itself. A push that fails is tried again, and the page and the health answer say so until it lands.
- **A write that does not fit the sheet's own definition is refused**, and the page says so. The Desk writes only the fields that the contract says it writes, and leaves every other field as it was. Where gitsheets cannot write a record without changing another value in it, such as a date without quotes, the write is refused and says how the bot puts that right.
- **Where a later definition no longer takes an act that was accepted**, the act stays kept, the page says so, and it is tried again each time the bot pushes.
- **The bot's checkout gets it at its next sync.** The kit's sync pulls before it pushes.

**Two writers.**

- **Where the person and the bot changed one record close together, the person's write stands.**
- When the server's push is refused because the bot pushed first, the server pulls and puts the person's commit on top. Where both changed the same record, the fields the person wrote are as they wrote them.
- When the bot's sync meets a commit of the person's on a record it changed too, the person's stands in the same way. This half is the kit's to do. Until it does, its sync stops there with an item of its own for the person, and nothing of either side is lost.
- **The bot is shown the difference as an item**: which record, what it had written, and what stands now.
- Where the bot had taken the record away meanwhile, it is there again as the person left it, and the item says so.
- Two records, or two fields the Desk does not write, are no conflict.

**Pads** are written the same way, on their own branch of the same clone. Where no remote is named they can be in the bot's checkout [for one more release](pads.md#pads-in-the-bots-own-checkout). Where two Desks write one pad, each text is in the history, and the one that was pushed last stands.

### The change feed

> Built, by plan [`contracts`](../plans/contracts.md).

- **The heartbeat script gives the bot one item for each change the person made to a record with a contract** since the last cycle: which record, what changed, and from what to what.
- **It wakes nothing.** A change adds no line to the wake file. The item comes with the next check, as principle 15 says.
- The items come from what the server wrote for the person, once the remote has it: `GET /api/bot/records/changes`. The loop drops a key it has seen, so each change is given once. Where the person's write stands over one of the bot's, that is an item of its own beside it.
- **A contract can say that a change gives no item.** A change to a pad gives none. A line of a pad that the person sends to the bot is a message, and goes the way of any message.
- **An item asks for nothing by itself.** What the bot is expected to do with a change is in the record's contract.
- **The items for answers on cards are unchanged**: an ask, decisions, a step, an approval request, a card that says all is done, and a nudge go as they do today, and wake the loop.

### Approvals

The Desk is where the person approves what the bot may not do on its own ([model](model.md), *Approval*). Two rows join the loop for it:

| Extension point | What the Desk adds |
| --- | --- |
| Post command | `approval request`: stage a request card with its actions. `approval used`: report what was done with an approval. |
| A gate command | `approval claim`: takes the approval of one action of a request and says yes with the record's id and the claim's, or no with the reason. The bot runs it right before an approved action. `approval check` looks and takes nothing. |

- **A claim is atomic.** The server takes claims one after another. It writes the claim to the record and to its log before it says yes, so an approval gives one yes however many ask, and whether or not the use is ever reported. A claim whose answer was lost is taken all the same.
- The command asks the server, never the record file. The server keeps its own log of the decisions it wrote and answers yes only when the record and its log agree, so a record the server did not write does not count. The record is written first and the log second, so a write that is cut off is no approval.
- **What became of an approval is looked for in both places.** Before a yes, the server also looks in the repository for a use or a withdrawal of it, and one there ends it, whatever the log says. The log may be from a backup made earlier. What cannot be read there is a no. A claim that failed between the two writes was told no yes, and the running server remembers that it took nothing. After a restart it counts as taken.
- **The exit status is 0 for yes, 4 for no, and another for no answer.** Only 0 is a yes. Help among the arguments never exits 0.
- **The server owns the fingerprint of what a card shows.** It takes it from the stored attachment or from the text, and refuses a request that names another one for it. A fingerprint of anything else needs a name for what it is of, and the card says that this is not what is shown. An action with no fingerprint says so on the card, and a claim that names one gets a no.
- **Nothing on a card is hidden.** Why it is asked and what waits on it may have several lines, and no characters that cannot be seen or that change the order of the text. The line, what it changes and the name of a fingerprint are one line each, without characters that cannot be seen or that change the order of the text. In all of these, and in the text that will be run or sent when nothing in it is hidden, the card points out letters that can pass for others: any character outside plain English in an address or a path, and a word that mixes English letters with those of an alphabet that looks like it. Other words in any language are left alone, so that the warning keeps its weight. What will be run or sent is shown as it is, and when it has such characters the card says so before it is opened. A text that cannot be stored and read back as it is, is refused.
- **Every request ends.** One that does not say when gets the deployment's own length of time, and the card shows it. An end more than 30 days after the request is refused, because a yes with an end far away is one that does not end.
- **An answer is an item.** When the person answers, the server adds a line to the wake file, and the heartbeat script prints an item addressed to the thread. The item says what was decided. It is not the approval, which only a claim can confirm. Its `reply` names the message with the card.
- **An answer is held on the page** for the time it can be undone, and is sent after it. Nothing has left the page before, so closing it undoes the answer as well. A withdrawal is held and sent in the same way. It wakes nothing: the bot's next claim says no, and an answer that is printed after it names what was withdrawn.
- **What a migration ended in the log is ended in the repository too.** Standing approvals were ended by the migration that took them out. It adds rows to the log: the end of each, and a withdrawal for each action that was approved that way. The server writes the same records to the repository when it next opens it, and brings the definitions of the sheets there up to its own. Until then the log alone makes a claim say no.
- The deployment's rule card says which actions need an approval and that the Desk's record is the one that counts. A deployment may keep a typed word in chat as a second way in.
- A message typed in a thread is conversation. It is never an approval, however it is worded.
- **Approvals have a mode**, which the deployment sets: `off`, `plain` or `separate`. Without the setting they are off. A server that has the settings which set it apart, and not this one, is in `separate`, as it was before there was a choice.
  - *Why plain exists*: to set the server apart takes root, a user of its own, and a bot without `docker` and `sudo`. Most deployments run the bot and the Desk as one user, and would have to give up what the bot can do. They still want one recorded place to say yes. What holds the bot back there is its own rules and the agent runtime's permissions.
  - *Why separate exists*: in plain mode any process of the bot's user can send the identity header, or change the server's files, so a decision could be forged. Where a yes must be proof, the server has to be out of the bot's reach.
  - **In plain mode none of the checks below is made.** Approvals are off only when the repository for the records cannot be used, or in development mode, where no person is identified.
  - **Who may answer is the same in both.** A decision is written only on a request with the person's identity, past the same guards on origin and header. The bot's credential writes none, and no route is there to make forging easier.
  - **The mode is said and kept.** It is in the health answer with a sentence on what it means, in each answer to a claim and a check, and in each record of a decision and a use. A record without one is from before there was a choice, and is `separate`.
  - **A yes is as strong as its weakest part.** One given in plain mode stays plain when the Desk is set apart later. A claim may require `separate`. Then a plain yes gets a no and is not taken.
- **In separate mode the server is out of the bot's reach.** Approvals are offered there only where the server runs as a different user from the bot, listening where the bot's user cannot connect as the person: a socket only the private network's proxy may reach. On a host where any process can send the identity headers to the server, a decision could be forged, so the server refuses to enable approvals in this mode there and says why. Chat and plain mode do not need this separation.
- **The server checks it, at each start and while it runs.** What is quick to look at on the host is looked at again before every answer, check and claim: the bot's user and its groups, the configured paths, the sockets and the top of each directory. The user and its groups may be up to 2 seconds old there, so that many questions are not as many lookups. The files inside them and the proxy are looked at every 10 minutes, and every 30 seconds while something is wrong. Approvals stay off, with each reason shown at the foot of the thread list, in the health answer and by the skill's `status`, unless all of this holds:
  - The bot's user is named, is another user than the server's, and is in no group that is as good as root or lets it become root, such as `docker` or `sudo`. Every group has to be known: a lookup that fails, leaves a group without a name or takes more than 2 seconds counts as a problem. The lookup program is called by its full path and never found through `PATH`.
  - **Each configured path is the real one.** A setting that goes through a link is refused, wherever the link is: the sockets, the page, the data, the backups, the repository, the credential and the wake file. A link can be made to lead elsewhere after it was looked at.
  - The person's socket is in a directory that only the server's user can open.
  - The bot's socket is in a directory of the server's user that the bot's user cannot change.
  - The bot's user can change neither the server's program, its git hooks and settings, the program that runs it, the page, the data, the backups, the repository for the records, nor the directories above them. A page that is not there counts as one the bot could put there. A file that others may write to through an access control list counts as one it can change, because the server does not take such lists apart.
  - **The proxy does not take the bot's host for the person.** A private network often knows a whole host as its owner. Then any program on that host opens the Desk's own address and is let in as the person, socket or not. So the server opens its address from its own host, once plainly and once with a forged identity, and looks who it was taken for. Only a request that arrives at the person's socket counts. An address it cannot open is not taken for a safe one.
- **When that stops being true in separate mode, approvals go off and no approval stands** until it is true again.
- **What the server cannot see** is the deployment's to keep: a bot that can become root by a rule in `sudoers`, that is an operator of the network's proxy, or that can sign in to another device of the person's can still answer as the person.
- **What this protects.** With that separation, a decision is the person's: the bot cannot write one, and cannot make the server say yes to what the person did not approve. Without it, a decision is a record that the bot could have written itself, and the Desk says so.
- **What the command does not do.** `approval claim` is how an honest bot learns what is approved. It is not where approvals are enforced, because the bot controls its own environment: it can change its settings or its copy of the command, or not run it.
- **A guard that enforces approvals is outside the bot's control.** It runs as another user, from a copy of the command the bot cannot change. It takes the socket's path from a file that root owns, and verifies who owns the socket before it trusts an answer. The command does that with `--socket` and `--expect-owner`, and then reads none of the bot's settings. It requires a yes of mode `separate`, with `--require-mode`. Which request and action to claim it can only learn from the bot, so the fingerprint alone ties the yes to what the guard is about to do. It has to be of the whole of that, where it goes included: of the command and not only of the file it sends.
- **The agent runtime's own permission system is separate.** The Desk cannot make the runtime run a command it refuses. A deployment lines the two up with narrow rules in the runtime's settings for what it approves in the Desk, and those settings stay the person's to change.

## Extensions

Each is optional and off until the deployment turns it on. The Desk is complete without any.

| Extension | Provides |
| --- | --- |
| Asks | Questions from other bots, delivered as asks. |
| Google Calendar | The events of the person's calendars by day, as [Reading Google Calendar](#reading-google-calendar) says. Off by default, because it reaches outside. Built. |
| Outside conversations | A reference to a thread in a team chat tool, shown as a link. |
| Agent runs | A way to ask the bot's harness to stop a [worker](#work), for the Stop on its card. Planned, in [`pinned-work`](../plans/pinned-work.md). The status of a worker on a thread needs no extension. |

Burn was an extension of the first design, and is [not planned](model.md#not-planned). Project names from an outside source were another. In its place a [project](contracts.md#project) can carry a link to the same project in another system, and linking to a particular system is a deployment's own.

An extension is a small module with a declared shape. It reads; it does not write to the stores except through the server.

## Distribution

- The server and the client live in this repository.
- The loop side ships as a kit skill in this repository: the heartbeat script, the cycle scripts, the post command, the due script, the wake section, the unit template. A deployment installs it with the skills tool and turns it on in its settings.
- The name a person sees is a setting. "Desk" is the default.

## What it is not

- Not a team tool. One person, their bot, their work.
- Not a replacement for the bot's presence in team chat.
- Not a planning system for projects that have one.
- Not the agent runtime's permission system. It records the person's decisions; it does not grant the runtime anything.
