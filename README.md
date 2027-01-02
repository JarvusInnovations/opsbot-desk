# opsbot-desk

The Desk: one structured place where a person and their ops bot drive work together.

It is a small app that any [opsbots](https://github.com/JarvusInnovations/opsbots) deployment can opt into. Threads are the base unit. A thread starts on a whim and gains structure only when it earns it: a done-when makes it an effort, and a stream gives it a home. The front page lays out one path through the day, and everything else stays one tap behind it.

Status: in daily use by one deployment. Built so far: threads with files and pages; cards for questions, decisions, steps, approvals and what the bot owes; workers shown on the threads they serve; live pull request and issue status; tasks read and written in the bot's own records; archiving and search; and the front page, one page for the day that the app opens on. Pads and the calendar reader are a part of it, and off by default. The specs and plans in this repository say what comes next and in what order.

| Directory | What is in it |
| --- | --- |
| `specs/` | What should be true |
| `plans/` | The work in flight |
| `design/` | The clickable mock and its design notes |
| `server/` | The Desk server: Bun, Fastify, SQLite |
| `client/` | The web app: Vite, React, Tailwind |
| `skills/opsbot-desk/` | The kit skill that joins the Desk to a bot's loop |
| `e2e/` | The built page in a real browser, against a real server |

## Run it for a bot

The Desk runs beside one bot, on the bot's host, for one person. It needs the opsbots kit, Bun, and a private network whose proxy says who is asking, such as Tailscale Serve. The skill has the setup in order: [skills/opsbot-desk/SKILL.md](skills/opsbot-desk/SKILL.md), under *Set it up*.

## Work on it

Tools come from [asdf](https://asdf-vm.com/), pinned in `.tool-versions`.

```bash
asdf install
bun install
```

`bin/dev` runs the server and the client together, each on a free port, so several worktrees can run at once. It uses the server's development mode, which turns sign-in off and answers this machine only. Its data is in `.data/`.

Each package has the same scripts: `lint`, `format`, `format:check`, `typecheck` and `test`. CI runs them all. At the root, `lint` and `format` cover the loop skill, and `bun run build:skill` writes its command table.

The browser tests build the page first, and need a browser. [e2e/README.md](e2e/README.md) says how they are laid out and how to keep them fast.

```bash
cd e2e
bunx playwright install chromium   # or set DESK_E2E_BROWSER to a Chrome you have
bun run test
bun src/shots.ts <directory>                      # pictures of the main screens
bun src/shots-approvals.ts <directory>            # and of everything about approvals
bun src/shots-plain-mode.ts <directory>           # and of what says that approvals are in plain mode
bun src/shots-work.ts <directory>                 # and of the workers of a bot
bun src/shots-references.ts <directory>           # and of pull requests, issues and asks
bun src/shots-decisions.ts <directory>            # and of decisions to confirm
bun src/shots-checks.ts <directory>               # and of the checks on the card of a pull request
bun src/shots-your-step.ts <directory>            # and of a step only the person can take
bun src/shots-answer-stages.ts <directory>        # and of an answer on a card on its way to the bot
bun src/shots-records.ts <directory>              # and of the bot's tasks, with a card and without
bun src/shots-record-threads.ts <directory>       # and of tasks with a thread, and one that starts one
bun src/shots-thread-names.ts <directory>         # and of titles and icons; needs a font with emoji
bun src/shots-archive.ts <directory>              # and of archived threads
bun src/shots-done-card.ts <directory>            # and of a card that says all is done
bun src/shots-thread-links.ts <directory>         # and of links to other threads
bun src/shots-pads.ts <directory>                 # and of a day's pad, its calendar and the open todos
bun src/shots-pad-send.ts <directory>             # and of lines of a pad on their way to the bot
bun src/shots-front-page.ts <directory>           # and of the front page in its main states
bun src/shots-event-pads.ts <directory>           # and of meetings with their notes
bun run test:push                                 # one real push; needs the internet and Google Chrome
```

[docs/releasing.md](docs/releasing.md) says how a release is cut and what its tag means for a bot.

## HTML from the bot

An HTML file the bot attaches, or a folder it posts with `--page`, is shown in the app at `/views/` and `/pages/`. What is in one is treated as untrusted: the server sends it with a policy that gives it no origin, lets it load only its own files, and keeps it from calling anything, the Desk included. Under *Views*, `specs/architecture.md` says how. A proxy in front of the Desk must pass those headers on as they are.

## Settings

The server reads these once, at start. A wrong value stops it and says what to change.

| Setting | Default | What it is |
| --- | --- | --- |
| `DESK_ALLOWED_IDENTITY` | none, required | The one identity the private network's proxy may let in, as the proxy sends it |
| `DESK_ALLOWED_HOSTS` | none, required | The host names the person opens the Desk at, such as `desk.example.com`, with the port when it is not the usual one. Separate several with commas. Any other is refused |
| `DESK_IDENTITY_HEADER` | `tailscale-user-login` | The header that carries the identity |
| `DESK_IDENTITY_NAME_HEADER` | `tailscale-user-name` | The header that carries the person's name |
| `DESK_HOST` | `127.0.0.1` | A loopback address. The server refuses any other |
| `DESK_PORT` | `4380` | |
| `DESK_DATA_DIR` | `~/.local/share/opsbot-desk` | The conversation store, its attachments and pages, and the bot's credential. A local disk |
| `DESK_WAKE_FILE` | none | Where a line goes when the person writes |
| `DESK_NAME` | `Desk` | What the person sees the app called |
| `DESK_BOT_NAME` | `Assistant` | What the person sees the bot called |
| `DESK_MAX_ATTACHMENT_MB` | `25` | The largest attachment. Pages have limits of their own: 500 files, 50 MB in all, 25 MB for one file |
| `DESK_MAX_STORAGE_MB` | `10240` | What all attachments and pages together may take up. At the limit new files are refused and messages still go |
| `DESK_NIGHTLY_AT` | `03:30` | When the store is checked and backed up, in the host's time zone |
| `DESK_BACKUP_DIR` | none | Where the nightly backup goes. No backup is made without it. The server makes this directory private to its user, so give it one of its own |
| `DESK_BACKUP_KEEP` | `14` | How many backups to keep |
| `DESK_PUSH_CONTACT` | this repository | Who a browser vendor's push service may contact: a `mailto:` or `https:` address |
| `DESK_REPO_TAGS` | none | What repositories are called for short, where a message names one of their pull requests or issues: `example/trail=TRAIL, example/site=SITE`. One without a tag goes by `owner/repository` |
| `DESK_GITHUB_TOKEN_FILE` | none | A file that holds a token for GitHub and nothing else, with which the server reads how those pull requests and issues stand. Read access is enough. Without one they are shown without their state |
| `DESK_GITHUB_TOKEN_FILES` | none | More such files, one for each owner: `exampleorg=~/keys/one,exampleuser=~/keys/two`. `owner/repository=path` is for one repository and goes before its owner's. `*=path` is the default, as `DESK_GITHUB_TOKEN_FILE` is, so only one of them can be set |
| `DESK_GITHUB_TOKEN` | none | The token itself, in the place of the file. Everything that can read the server's environment can read it, so the file is better |
| `DESK_GOOGLE_CLIENT_FILE` | none | A file with the `client_id` and `client_secret` of the Google application the sign-ins below are for, as JSON. Private to the server's user, or it is not used. `calendar setup` of the skill writes it, and the next one |
| `DESK_GOOGLE_ACCOUNTS` | none | The Google calendars the server reads, which only the person is given: `work=~/keys/work;primary;trips:abc@group.calendar.google.com,home=~/keys/home;primary`. For each account a name, the file that holds its sign-in (a refresh token and nothing else, private to the server's user) and its calendars, 20 at most. A calendar without a name of its own goes by the account's. Access to read calendars is enough. Without an account nothing is asked of Google |
| `DESK_APPROVAL_HOURS` | `72` | How long an approval request stands when it does not say. After that it can be neither answered nor used. No request stands longer than 30 days, whatever is set here |
| `DESK_OWED_STALE_MINUTES` | `120` | How long something the bot owes in a thread stands before it is shown as stale. The bot's loop is reminded of it then, and again each time as long has passed |
| `DESK_BOT_THREADS_PER_DAY` | `6` | How many threads the bot may start in any 24 hours. Past it, it is refused and told so. With `0` it can start none |
| `DESK_TIME_ZONE` | the host's | The person's time zone, such as `Europe/Zurich`. Which day is today, and which day an event is on, is decided in it, and when something the bot owes wakes |
| `DESK_RECORDS_REMOTE` | none | The `https` address of the bot's repository, without a name or a token in it. The server keeps a clone of its own, in the data directory, and there reads and writes the bot's tasks and the person's pads. It works there and not in the bot's checkout. Without it pads are where `DESK_PADS_REPO` says, or nowhere, and the bot tells of its tasks by command. Goes together with the next one |
| `DESK_RECORDS_TOKEN_FILE` | none | A file that holds the token to pull and push that repository with and nothing else, private to the server's user. It is read each time it is needed. On GitHub: a fine-grained token for this one repository, with Contents read and write |
| `DESK_RECORDS_BRANCH` | `main` | The branch the bot works on. What the person does to a task is a commit on it |
| `DESK_PADS_REPO` | none | Goes with the next release. The bot's own checkout, or its git directory. Where no `DESK_RECORDS_REMOTE` is set, pads are on a branch there, which the bot's loop pushes. With a remote that one is used, and this only says where pads were before: they stay off until the remote has them all. A server that is set apart does not start with it, unless a remote is set |
| `DESK_PADS_BRANCH` | `desk/pads` | The branch of that repository that has the person's pads. The server makes it at the first save. Only the Desk writes to it, and it may hold nothing else. Git cannot have it beside a branch called `desk` |
| `DESK_APPROVALS` | `off` | Whether the person can approve things here: `off`, `plain` or `separate`. `plain` is for a Desk that runs as the same user as the bot. It records the person's answers, and nothing keeps the bot from answering itself. `separate` needs the settings below, and approvals stay off while the server finds that the bot could answer. When this is not set and `DESK_BOT_USER`, `DESK_SOCKET` or `DESK_REPO` is, it is `separate` |
| `DESK_BOT_USER` | none | The user the bot runs as. This and the next five set the server apart from the bot, which `separate` needs. With them, every path in these settings must be the real one: approvals stay off while one goes through a link |
| `DESK_SOCKET` | none | A Unix socket for the person's requests, which the proxy is pointed at. Its directory must be open to the server's user only. Goes together with `DESK_BOT_SOCKET`, and then there is no port |
| `DESK_BOT_SOCKET` | none | A Unix socket for the bot's requests. It takes the bot's credential and nothing else. Its directory belongs to the server's user, and the bot's group may read it |
| `DESK_TOKEN_FILE` | `bot-token` in the data directory | Where the bot's credential goes when the bot is another user. Its group may read it |
| `DESK_REPO` | none | A git repository of the server's own, with a branch checked out, for the approval records. With `plain` the server makes one when this is not set: the data directory's path with `-approvals` after it |
| `DESK_REPO_REMOTE` | none | A remote of that repository to push each record to. Never a path on this host: git would run that repository's hooks as the server's user |
| `DESK_CLIENT_DIR` | `client/dist` | The built page |
| `DESK_LOG_LEVEL` | `info` | |
| `DESK_DEV` | off | Development mode. Sign-in is off, for this machine only |

## Back up and restore

Back up the directory in `DESK_BACKUP_DIR` with the rest of the host. Do not copy `DESK_DATA_DIR` while the server runs: a copy of a live SQLite file can be broken.

Each backup is one directory with the database, every attachment, the files of every page and a manifest. It holds the whole conversation and the key that signs push messages, so keep it as private as the conversation.

```bash
cd server
bun run backup --from <data dir> --to <backups dir>   # safe while the server runs
bun run backup --verify <backup dir>
bun run restore --from <backup dir> --to <data dir>   # stop the server first
```

The bot's records and the person's [pads](specs/pads.md) are not in it. They are in the bot's repository, and the server pushes each change there by itself. What it could not push yet is in the backup, for the tasks. Pads in the bot's own checkout are pushed by the bot's loop at the end of each cycle. For pads in the clone it is in `records.git` in the data directory alone, so look at the health answer before you take a data directory away.

`restore` checks the backup before it touches anything. It refuses a directory that already holds a Desk, unless `--set-aside` tells it to move that one to a directory beside it.

Where approvals are on, leave the repository for the records (`DESK_REPO`, or the directory ending in `-approvals` beside the data) as it is when you restore. It knows which approvals were used or withdrawn since the backup, and the server asks it before it says yes. If that repository has to go back in time too, those approvals count again until they end: withdraw them on their cards before the bot goes on.

## License

[MIT](LICENSE).
