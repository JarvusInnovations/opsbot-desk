// What the command can do, in one place. The help texts, the errors and the command table in
// SKILL.md all come from here.

export const DESCRIPTION =
  "Post to the Desk, read what the person wrote there, and check the Desk's setup.";

const WHICH = "<request> <action> [--fingerprint <text> | --file <path> | --text <text>]";
const GUARD = "[--socket <path> --expect-owner <user>]";
const MODE = "[--require-mode <plain|separate>]";
const ASKED = {
  "--fingerprint": true,
  "--file": true,
  "--text": true,
  "--require-mode": true,
  "--socket": true,
  "--expect-owner": true,
};
const NO_KINDS =
  "kinds were removed, and standing approvals with them: name the request and the action, as in approval claim <request> 1";
const REMOVED = { "--kind": NO_KINDS, "--target": NO_KINDS };

/** What goes with the word `new` in the place of a thread, in each command that posts. */
export const START_FLAGS = ["--title", "--topic", "--icon", "--from"];
const START = Object.fromEntries(START_FLAGS.map((flag) => [flag, true]));
const WHERE =
  "(<thread> | new --title <text> --topic <key> [--icon <emoji>] [--from <thread>[#<message>]])";
const AS_POST = " With `new` in place of the thread it starts a thread, as in `post`.";

/**
 * `flags`: true takes a value, false does not. `removed`: what to say to a flag that was there once. `strict`: help only by itself, and no word that looks
 * like a flag. `gate`: the exit status is the answer, so help exits 2.
 */
export const COMMANDS = {
  post: {
    usage: `post ${WHERE} [--to <message>]... [--step <text> | <text> | -] [--file <path>]... [--page <folder> [--page-title <text>]] [--card <json>]... [--owes <text> [--wakes <day or day and time>]]... [--settles <owed>]... [--thread-link <thread>[#<message>]]...`,
    summary:
      "The only way the bot writes to the Desk. `--step` adds a live step; text (or `-` for stdin), a file, a page or a card is the answer and ends the steps. The first arguments are an item's `reply`, whole. Repeat `--to` for one reply to several messages of the thread. For an answer on a card, `--to` is the message with the card. `new` in place of the thread starts a thread that opens with this post, which cannot be a step. `--title` and `--icon` are as in `thread title`. `--topic` is your own key for what the thread is about, in lower case, such as `nightly-report`: where a thread that is not archived has it, you get that thread, `existing: true`, and nothing is posted. `--from` names the thread it grew out of, or one message there, which then shows a line with a link. `--to` names the message it answers, which it must for 30 minutes after the person stops you, and that is then what it grew out of. Refused with `TOO_MANY_CHATS` past the limit of this Desk, 6 in 24 hours unless it was set. Exit 3: the person stopped this or sent it again, so post nothing more in answer to it. With several `--to`, the error names which. `--page` shows a folder with an `index.html` as a web page, one to a post: at most 500 files, 50 MB in all and 25 MB each, and no links. `--owes` says what you will do next in this thread, and puts a card for it on this message, as `owed` does: one for each promise. `--wakes` beside one `--owes` is when that card wakes, as in `owed`. `--settles` says that this post delivers what you owed, and closes that card with it. Refused with `ALREADY_SETTLED`, and then nothing is posted, when the card is closed. `--thread-link` links another thread on a line of its own after the text, or one message in it. In the middle of a sentence write `thread:<thread>` or `thread:<thread>#<message>` instead. The page shows the thread's icon and title there. One that is not there is shown as unknown thread, and `warning` names it: the message is posted all the same.",
    flags: {
      "--to": true,
      "--step": true,
      ...START,
      "--file": true,
      "--page": true,
      "--page-title": true,
      "--card": true,
      "--owes": true,
      "--wakes": true,
      "--settles": true,
      "--thread-link": true,
    },
    examples: [
      'post <thread> --to <message> --step "Reading the two screenshots"',
      'post <thread> --to <message> "The legend covers the trail."',
      'post <thread> --to <first> --to <second> "Yes to both."',
      'post <thread> --to <message> --file .scratch/desk/plan.pdf "Here is the plan."',
      'post <thread> --to <message> --page .scratch/fares --page-title "Night train fares" "Sort them as you like."',
      `post <thread> --to <message> --card '{"kind":"link","title":"Hut booking","url":"https://example.com"}'`,
      'post <thread> --to <message> --owes "Write the title section into the grid spec" "The grid is agreed."',
      'post <thread> --to <message> --owes "Run the standings" --wakes 2026-01-12 "I run them on Monday."',
      'post <thread> --to <message> --settles <owed> "The title section is in the spec."',
      'post <thread> --to <message> --thread-link <other thread> "We settled the dates in the other thread."',
      'post new --title "Nightly report" --icon "🌙" --topic nightly-report "All is well."',
    ],
  },
  ask: {
    usage: `ask ${WHERE} [--to <message>]... --why <text> [--option "<label>::<what it leads to>"]... [--recommend <n>] [--multi [--allow-none]] [--blocks <text>] [--if-silent <text>] "<question>"`,
    summary:
      "Ask the person something, with a card in the thread where the work is. `--why` says why now. Give no `--option`, or two to nine: they are numbered from 1 in the order given, and the words after `::` may be left out. `--recommend` is the number of the one you would take. `--multi` lets the person choose several, and with `--allow-none` also none of them. To have choices of yours confirmed, use `decisions` and never `--multi`. `--blocks` says what waits for the answer, and `--if-silent` what you will do without one. The person can always answer in their own words. The answer comes back as a check item. It is never an approval. Prints the ask's id." +
      AS_POST,
    strict: true,
    flags: {
      ...START,
      "--to": true,
      "--why": true,
      "--option": true,
      "--recommend": true,
      "--multi": false,
      "--allow-none": false,
      "--blocks": true,
      "--if-silent": true,
    },
    examples: [
      'ask new --title "Hut for the May trip" --icon "🏕️" --topic may-hut --from <thread>#<message> --why "The hut wrote that the big room is taken." --option "The small room" --option "Another weekend" "What should I book?"',
      'ask <thread> --to <message> --why "The hut opens its book on Monday." --option "The first::Two beds" --option "The second::Four beds, a longer walk" --recommend 2 --blocks "The booking" --if-silent "I book the second on Sunday evening." "Which weekend?"',
      'ask <thread> --why "The page needs a title." "What should the trail be called?"',
    ],
  },
  "ask withdraw": {
    usage: "ask withdraw <ask> [--reason <text>]",
    summary:
      "Take back a question that no longer needs an answer, such as one the person settled in a message. Its card says so, with the reason. Refused with `ALREADY_ANSWERED` once it was answered.",
    strict: true,
    flags: { "--reason": true },
    examples: ['ask withdraw <ask> --reason "You said it in the thread: the second one"'],
  },
  decisions: {
    usage: `decisions ${WHERE} [--to <message>]... --why <text> [--blocks <text>] [--if-silent <text>] [--keep-label "<word>"] --item "<statement>[::<detail>[::<alternative>]]"... "<title>"`,
    summary:
      'Have several choices you made, or propose, confirmed at once, with one card in the thread where the work is. Every one counts as kept until the person flips it to Change, so one tap confirms them all. Repeat `--item`, two to twelve times: they are numbered from 1 in the order given. The statement is one line of at most 200 characters that says what is true if it is kept. The detail is a line or two more. The alternative is what you do when the person says change and no more. A change is no refusal: read their words. Without one they have to say what they want instead. Leave out a part between two `::` with nothing in it. `--blocks` says what waits for the answer, and `--if-silent` what you do meanwhile. `--keep-label` puts another word on the card for Keep, one or two words of at most 16 characters, for when "keep" would say the opposite of what the title asks. The answer comes back as one check item. It is never an approval. Prints the id.' +
      AS_POST,
    strict: true,
    flags: {
      ...START,
      "--to": true,
      "--why": true,
      "--blocks": true,
      "--if-silent": true,
      "--keep-label": true,
      "--item": true,
    },
    examples: [
      'decisions <thread> --to <message> --why "The map is drawn, and these were open in the brief." --blocks "Sending it to the printer" --if-silent "I go on with the back of the map." --item "The trail is red::It is the color on the signs.::Blue, as on the old map" --item "Huts have no phone numbers on the map" "Two choices the new map made"',
    ],
  },
  "decisions withdraw": {
    usage: "decisions withdraw <decisions> [--reason <text>]",
    summary:
      "Take back decisions that no longer need an answer, such as ones the person settled in a message. The card says so, with the reason. Refused with `ALREADY_ANSWERED` once they were answered.",
    strict: true,
    flags: { "--reason": true },
    examples: ['decisions withdraw <decisions> --reason "You settled these in the thread"'],
  },
  step: {
    usage: `step ${WHERE} [--to <message>]... --why <text> [--waits <text>] [--do "<step>"]... [--link <url>] [--copy "<label>::<text>"]... [--returns "<label>" | --returns-optional "<label>"] [--due <time>] [--record <sheet>:<id>] "<title>"`,
    summary:
      "Put a step on a card that only the person can take and that you wait on, such as creating a token. The title is the step as an instruction, and `--why` says why now. `--waits` says what waits on it. Repeat `--do` for how to do it, in order: at most nine lines of plain text, where a link is `[words](https://…)` and a command stands in backticks, which the page shows as code with a button to copy it. Quote such a text with single quotes, or the shell runs the command. `--link` is the one place to go, an https address. Repeat `--copy` for a text to copy, at most five. `--returns-optional` names one short text that would help you with the Done, such as a note, and the Done works without it. `--returns` names one you cannot go on without, such as the path of a file, and the Done waits for it. Neither is ever a secret. `--due` is a day (`2026-01-09`), a time with its zone, or `12h` or `3d` from now. `--record` makes the card the face of a record of yours, such as `tasks:renew-the-permit`: then each answer names it, and `record closed` ends the card. Refused with `RECORD_HAS_CARD` while another card is its face. A record that belongs to no thread yet belongs to this one from then on, at this card. Each answer comes back as a check item. After a Done, look for yourself and say what you saw with `step verified`. Prints the step's id." +
      AS_POST,
    strict: true,
    flags: {
      ...START,
      "--to": true,
      "--why": true,
      "--waits": true,
      "--do": true,
      "--link": true,
      "--copy": true,
      "--returns": true,
      "--returns-optional": true,
      "--due": true,
      "--record": true,
    },
    examples: [
      'step <thread> --why "It ends in May." --record tasks:renew-the-permit --due 2026-04-30 "Renew the permit at the town office"',
      'step <thread> --to <message> --why "The map shows how its pull requests stand." --waits "The states on the map" --do "Open [the token page](https://example.com/tokens) and choose New." --do "Save the token in a file on this host." --link https://example.com/tokens/new --copy "The name to give it::trail-map" --returns "The path of the file you saved it in" "Create a token that can read example/trail"',
      'step <thread> --why "They take no mail." --due 2026-01-09 --returns-optional "Anything they said" "Call the hut and ask for the small room"',
    ],
  },
  "step verified": {
    usage: 'step verified <step> (--ok "<what you checked>" | --failed "<what you saw>")',
    summary:
      "What you found when you looked, after the person said Done. `--ok` closes the card and shows your words on it. `--failed` opens it again with what you saw, and the person can answer once more. Refused with `NOT_DONE` when their last answer is no Done, and with `ALREADY_CHECKED` when you said something else of it before.",
    strict: true,
    flags: { "--ok": true, "--failed": true },
    examples: [
      'step verified <step> --ok "The token reads example/trail"',
      'step verified <step> --failed "There is no file at that path"',
    ],
  },
  "step withdraw": {
    usage: "step withdraw <step> [--reason <text>]",
    summary:
      "Take back a step that is no longer needed, or that the person settled in a message. Its card says so, with the reason. Works while it waits for them, also when they put it off. Refused with `ALREADY_ANSWERED` after a Done or a Can't.",
    strict: true,
    flags: { "--reason": true },
    examples: ['step withdraw <step> --reason "The old token still works"'],
  },
  owed: {
    usage:
      'owed <thread> [--to <message>]... [--waits-on <text>] [--wakes <day or day and time>] [--ref <key>] "<what you will do>"',
    summary:
      "Put something you will do on a card in its thread, without a message: what you promised and have not done yet. With a message, `post --owes` is the way. One line of at most 160 characters, and one card for each promise. `--waits-on` says in a few words what outside you it depends on. `--wakes` is for what you will not do before a time: a day, such as `2026-01-09`, which is 8:00 am, or `\"2026-01-09 14:30\"`, in the Desk's time zone (`DESK_TIME_ZONE`). Until then the card is scheduled: you do not owe it yet, and nothing reminds you. At that time it wakes you, once, with an item, and from then on it is a card as any other. A time in the past is refused. `--ref` is the key of the worker that does it, as in `work start`, when you have the key before the card: it links the two as `--owed` there does. The card goes under the last message named with `--to`, and otherwise under the latest one. It is open until you settle it, and the person sees that you owe it. They can nudge you. While it is open for longer than a set time, 2 hours unless the deployment says otherwise, your check brings it back each time as long has passed. Nobody is notified. Prints the card's id.",
    strict: true,
    flags: { "--to": true, "--waits-on": true, "--wakes": true, "--ref": true },
    examples: [
      'owed <thread> --to <message> "Write the title section into the grid spec"',
      'owed <thread> --waits-on "the builder" --ref <agent id> "Review the new map and say what is left"',
      'owed <thread> --wakes "2026-01-12 14:30" "Run the standings"',
    ],
  },
  "owed done": {
    usage: "owed done <owed> [--outcome <text>] [--with <message>]",
    summary:
      "Settle what you owed: what came of it in one line, the message of yours in the same thread that delivered it, or both. At least one. A post that delivers it settles it by itself with `--settles`.",
    strict: true,
    flags: { "--outcome": true, "--with": true },
    examples: [
      'owed done <owed> --outcome "The section is in the spec"',
      "owed done <owed> --with <message>",
    ],
  },
  "owed drop": {
    usage: "owed drop <owed> --reason <text>",
    summary:
      "Give up what you owed, with the reason in one line, which the card shows. Say it in the thread too, since the card notifies nobody.",
    strict: true,
    flags: { "--reason": true },
    examples: ['owed drop <owed> --reason "You chose the other layout, which has no titles"'],
  },
  "owed wake": {
    usage: "owed wake <owed> --at <day or day and time> | --clear",
    summary:
      "Set when a card of what you owe wakes, or move it, as `--wakes` does for a new one: a day, which is 8:00 am, or a day and a time, in the Desk's time zone. Until then it is scheduled. `--clear` takes the time away, and then you owe it now. Settling or dropping the card cancels it, and archiving its thread does not: when it wakes, the thread comes back. Nobody is notified. Running it again changes nothing.",
    strict: true,
    flags: { "--at": true, "--clear": false },
    examples: ['owed wake <owed> --at "2026-01-12 14:30"', "owed wake <owed> --clear"],
  },
  "owed list": {
    usage: "owed list [--thread <thread>] [--all]",
    summary:
      "All that you owe and have not settled, in every thread, the oldest first: how old each is, whether it is stale, what it waits on, which workers are at it (their labels, or `1/3 running`), how often the person nudged you, and its `reply` for `post`. What waits for its time is apart, under `scheduled`, the next first, with when it wakes: leave that until then. Run it before you wait, and work the oldest one that nothing holds up. `--all` has what was settled as well.",
    strict: true,
    flags: { "--thread": true, "--all": false },
    examples: ["owed list", "owed list --thread <thread> --all"],
  },
  done: {
    usage:
      'done <thread> [--to <message>]... [--did "<line>"]... [--left "<what was left out>"]... "<summary>"',
    summary:
      "Say that everything the thread set out to do is complete, with a card on which the person archives the thread with one tap. The summary says what was done, in plain text of at most 400 characters. Repeat `--did` for a list under it, at most six lines of 140 characters. Repeat `--left` for what was left out on purpose, at most three. Refused with `STILL_OPEN` while something in the thread needs the person, you owe something there, or a worker is at it, and with `ALREADY_OPEN` while another such card stands there. It is an offer: it does not count as something that needs the person, and nothing reminds them. A message from the person, a new card that is open, a promise or a worker withdraws it by itself. A promise with `--wakes` does so when it wakes, and until then it is not in the way. `not_yet` comes back as a check item with their words. So does `archived`, which you do not answer. Prints the card's id.",
    strict: true,
    flags: { "--to": true, "--did": true, "--left": true },
    examples: [
      'done <thread> --to <message> "The hut and both trains are booked, and the tickets are in the folder."',
      'done <thread> --to <message> --did "The hut is booked for two nights" --did "The tickets are in the folder" --left "A taxi from the station: you walk" "The trip is booked."',
    ],
  },
  "done withdraw": {
    usage: "done withdraw <done> [--reason <text>]",
    summary:
      "Take back a card that says all is done, when it is not so after all. The card says so, with the reason. Refused with `ALREADY_ANSWERED` once the person archived the thread or said Not yet. On one that is withdrawn already it changes nothing.",
    strict: true,
    flags: { "--reason": true },
    examples: ['done withdraw <done> --reason "One receipt is still missing"'],
  },
  "record closed": {
    usage: "record closed <sheet> <id> [--outcome <text>]",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. Say that a record of yours closed, such as a task the person did without the card. The card that is its face ends and says Done outside the Desk, with the outcome. One that the person said Done on is checked with it. A record without a card leaves the list. Nobody is notified. With neither it does nothing, and running it again is safe.",
    strict: true,
    flags: { "--outcome": true },
    examples: [
      'record closed tasks renew-the-permit --outcome "You told me on the phone that it is renewed"',
    ],
  },
  "record changed": {
    usage: "record changed <sheet> <id> --title <text>",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. Say what a record is called now, on its card and in the list. The step on the card keeps its own words.",
    strict: true,
    flags: { "--title": true },
    examples: ['record changed tasks renew-the-permit --title "Renew both permits"'],
  },
  "record link": {
    usage: "record link <sheet> <id> --thread <thread> [--message <message>]",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. Say which thread a record of yours belongs to, and which message there it came from, without a whole sync. It takes the place of the link it had. Without `--message` its row leads to the thread alone. You can do this before you told the Desk of the record: `listed` says whether it is in the list. Write the link onto your own record too. Nobody is notified, and running it again is safe.",
    flags: { "--thread": true, "--message": true },
    examples: [
      "record link tasks renew-the-permit --thread 0f3a9c5e7b1d2468ace0 --message 1a2b3c4d5e6f70819203",
    ],
  },
  "record unlink": {
    usage: "record unlink <sheet> <id>",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. Say that a record of yours belongs to no thread. Its row then offers to start one. With no link it does nothing. Take it off your own record too, or the next sync links it again.",
    flags: {},
    examples: ["record unlink tasks renew-the-permit"],
  },
  "records sync": {
    usage: "records sync --sheet <sheet> --file <json>",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. Tell the Desk which records of a sheet need the person now, all of them: what is not in the file leaves the list. The file is in your checkout, or `-` for stdin. It holds an array of at most 500 objects: `id` and `title`, and if you have them `due` (a day or a time with its zone), `url` (an https address), `rank` (a number, the lowest first), `thread` (the id of the thread it belongs to) and `message` (the one there that it came from). The person's row then leads there. Leave `thread` out when your record does not say: the link stays as it is. `null` takes the link away. A thread or a message that is not there is left out and named under `dropped`, and the rest is taken. The list shows those without a card, what is due first on top. An empty array empties the sheet. Nobody is notified. A file with a mistake in it changes nothing.",
    strict: true,
    flags: { "--sheet": true, "--file": true },
    examples: ["records sync --sheet tasks --file .scratch/open-tasks.json"],
  },
  "records list": {
    usage: "records list [--sheet <sheet>]",
    summary:
      "Goes with the next release, and is not for a sheet that is mapped to a contract. What you last told the Desk of your records and when, in the order of the list. `shown` says how the person sees each: as a `row`, by its `card`, or `sent` once they marked it as done. `note` is what they wrote with that. `thread` and `message` say where it belongs. Your own repository is what counts, and not this.",
    strict: true,
    flags: { "--sheet": true },
    examples: ["records list", "records list --sheet tasks"],
  },
  "approval request": {
    usage: `approval request ${WHERE} [--to <message>]... --why <text> --action <json>... [--waits <text>] [--ends <time>] [<text>]`,
    summary:
      "Ask for the person's yes, with a card in the thread where the work is. Each `--action` is one JSON object: `line` (a verb and a target in one sentence), and if they help `changes`, and what will be run or sent as `show` (words) or `file` (a file in the checkout). The Desk takes the fingerprint of what is shown. For one of anything else, such as a commit, give `fingerprint` and `fingerprint_of` (\"the commit\"), and the card says that it is not what is shown. `--ends` is a time, or `12h` or `3d` from now, at most 30 days away. Without it the Desk sets one. Prints the request's id. Refused with `APPROVALS_OFF` where approvals are off." +
      AS_POST,
    strict: true,
    flags: {
      ...START,
      "--to": true,
      "--why": true,
      "--action": true,
      "--waits": true,
      "--ends": true,
    },
    examples: [
      `approval request <thread> --to <message> --why "The fix is merged and checked." --action '{"line":"Deploy the site to production","changes":"The new map goes live","show":"bin/deploy production 4f2a91c"}'`,
      `approval request <thread> --why "The client waits for it." --ends 2d --action '{"line":"Send this draft to client@example.com","file":".scratch/draft.md"}'`,
    ],
  },
  "approval claim": {
    usage: `approval claim ${WHICH} ${MODE} ${GUARD}`,
    summary:
      "The gate: take the approval of one action of a request, right before the action. Exit 0: yes, with the request's id as `approval`, and `claim`, the id that `approval used` takes. An approval says yes once, so the next claim of it is a no. Exit 4: no, with the reason. Any other exit is no answer, so do not act on it either. Give the fingerprint of what is about to be run or sent, or the file or the text itself. The answer names the `mode`: `plain` is a record that nothing keeps the bot from making itself, `separate` is one that only the person can make. With `--require-mode separate` a plain yes is a no (`WEAKER_MODE`) and takes nothing. `--socket` and `--expect-owner` are for a guard that another user runs: it reads none of the bot's settings, and refuses a socket that is not that user's.",
    strict: true,
    gate: true,
    flags: ASKED,
    removed: REMOVED,
    examples: [
      "approval claim <request> 1 --text 'bin/deploy production 4f2a91c'",
      "approval claim <request> 2 --file .scratch/draft.md",
    ],
  },
  "approval check": {
    usage: `approval check ${WHICH} ${MODE} ${GUARD}`,
    summary:
      "Look whether the approval of an action stands, and take nothing. For finding out whether to ask again. Never act on it: two checks can both say yes to one approval. Exit 0: it stands. Exit 4: it does not, with the reason. `mode` and `--require-mode` are as for the claim.",
    strict: true,
    gate: true,
    flags: ASKED,
    removed: REMOVED,
    examples: ["approval check <request> 1 --file .scratch/draft.md"],
  },
  "approval used": {
    usage: `approval used <claim> --outcome <text> [--failed] [--fingerprint <text> | --file <path> | --text <text>] ${GUARD}`,
    summary:
      "Report what came of a claim, at once after the action, also when it failed. Once for each claim. `approval claim` prints the command to use. A fingerprint other than the claimed one is refused.",
    strict: true,
    flags: {
      "--outcome": true,
      "--failed": false,
      "--fingerprint": true,
      "--file": true,
      "--text": true,
      "--socket": true,
      "--expect-owner": true,
    },
    examples: [
      'approval used <claim> --outcome "Deployed, and the page answers."',
      'approval used <claim> --failed --outcome "The build broke. Nothing went out."',
    ],
  },
  presence: {
    usage: "presence <idle|working|asleep> [--text <few words>]",
    summary:
      'What the line at the top of the Desk says the bot is doing. The installed pieces keep the state right by themselves. Use it for the words: `presence working --text "Checking the backups"` when work that is not on the Desk takes more than a moment. The words last until the cycle ends. At most 120 characters.',
    flags: { "--text": true },
    examples: ['presence working --text "Checking the backups"', "presence idle"],
  },
  "work start": {
    usage:
      "work start <thread> [--to <message>] --label <text> [--kind <word>] --ref <key> [--owed <owed>]... [--repo <owner/repo> --branch <name>] [--pr <owner/repo#n>]...",
    summary:
      "Show a worker you started, such as a background agent, as a card in the thread it works for. `--ref` is the key your harness knows it by, such as its agent id: later events find it by that. `--label` is one line for the person. `--kind` is one word: builder, review, research. With `--to` the card is under that message of theirs, and otherwise under the latest one. `--owed` names a card of what you owe in this thread that the worker is for: repeat it for each. The person then gets from one card to the other. It settles nothing, however the worker ends. `--repo` and `--branch` say where its pull request will come from: give them when you made a worktree for the worker. The Desk then finds the pull request by itself, while the worker runs and for 30 minutes after, and shows it on the card. `--pr` names one that is there already. Refused with `NOT_FOUND`, `ALREADY_SETTLED` or `OTHER_THREAD`, and then nothing is started. Prints the work's id. A `--ref` that is open already gives back its work, and gets the links it did not have. One that ended in this thread opens its card again, with the label you give now: with the hook wired up you never need that.",
    strict: true,
    flags: {
      "--to": true,
      "--label": true,
      "--kind": true,
      "--ref": true,
      "--owed": true,
      "--repo": true,
      "--branch": true,
      "--pr": true,
    },
    examples: [
      'work start <thread> --label "Builder: night colors" --kind builder --ref <agent id> --repo example/trail --branch feat/night-colors',
      'work start <thread> --label "Builder: the title section" --kind builder --ref <agent id> --owed <owed>',
      'work start <thread> --to <message> --label "Builder: attachment viewers" --kind builder --ref <agent id>',
    ],
  },
  "work link": {
    usage:
      "work link --ref <key> [--owed <owed>]... [--pr <owner/repo#n>]... [--repo <owner/repo> --branch <name>]",
    summary:
      "Say later what belongs to a worker, as the same flags do in `work start`. At least one of them. `--owed` names what you owe in its thread that it is for. `--pr` puts a pull request on its card, by `owner/repo#n` or by its address, which can also be an issue's: 10 at most, and you seldom need it, because the hook and the branch bring them by themselves. `--repo` and `--branch` say which branch it works on, and go before what the hook read. Repeat `--owed` and `--pr` for several. The worker is the one that has the key, or had it last. It settles nothing and merges nothing. Refused with `NOT_FOUND`, `ALREADY_SETTLED` or `OTHER_THREAD`, and then nothing is linked. Running it again changes nothing.",
    strict: true,
    flags: { "--ref": true, "--owed": true, "--pr": true, "--repo": true, "--branch": true },
    examples: [
      "work link --ref <agent id> --owed <owed>",
      "work link --ref <agent id> --pr example/trail#12",
    ],
  },
  "work unlink": {
    usage: "work unlink --ref <key> [--owed <owed>]... [--pr <owner/repo#n>]...",
    summary:
      "Take such a link back. What you owe and the worker stay as they are. A pull request taken off stays off, also when a report of the worker names it again, until you link it. Running it again changes nothing.",
    strict: true,
    flags: { "--ref": true, "--owed": true, "--pr": true },
    examples: [
      "work unlink --ref <agent id> --owed <owed>",
      "work unlink --ref <agent id> --pr example/trail#12",
    ],
  },
  "work event": {
    usage: "work event --ref <key> [--step <line>] [--state <waiting|running>] [--link <url>]",
    summary:
      "What the harness saw of it. The hook in `templates/hooks` sends the steps and how the worker stands, so you need this only for `--link` (an https address where the work can be looked at, such as a preview) and `--state waiting`. A pull request goes on the card with `work link --pr`. A step is a tool's name and a short target, at most 120 characters, and ends a wait. With no work open under that key it does nothing and exits 0, with a line on stderr.",
    strict: true,
    flags: { "--ref": true, "--step": true, "--state": true, "--link": true },
    examples: [
      "work event --ref <agent id> --link https://example.com/preview/14",
      "work event --ref <agent id> --state waiting",
    ],
  },
  "work end": {
    usage: "work end --ref <key> --state <finished|failed|stopped> [--outcome <line>]",
    summary:
      "Say how it ended, and in one line what came of it. An end with `--outcome` takes the place of the one the hook or the Desk gave it, its state included. One without changes nothing once the work has ended. A worker that is resumed after it opens its card again.",
    strict: true,
    flags: { "--ref": true, "--state": true, "--outcome": true },
    examples: [
      'work end --ref <agent id> --state finished --outcome "Ready for your review"',
      'work end --ref <agent id> --state failed --outcome "The tests do not pass"',
    ],
  },
  "work list": {
    usage: "work list [<thread>]",
    summary:
      "The work that is open, in one thread or in all, each with the cards of what you owe that it is for, its pull requests and its branch. After a restart, end what no longer runs.",
    strict: true,
    flags: {},
    examples: ["work list"],
  },
  thread: {
    usage: "thread <thread> [--limit <n>] [--full]",
    summary:
      "What was said in a thread, oldest first: the latest 20 messages, long ones cut at 1000 characters unless `--full`.",
    flags: { "--limit": true, "--full": false },
    examples: ["thread <thread>", "thread <thread> --limit 100 --full"],
  },
  "thread title": {
    usage: 'thread title <thread> [--title "<text>"] [--icon "<emoji>"] [--clear-icon]',
    summary:
      "Say what a thread is called, and give it one emoji. At least one of the three. Do it after the person's first message in a thread, and again when its subject has become another: run `threads` first, and choose both to differ from the others. A title is one line of at most 80 characters. An icon is exactly one emoji. Refused with `HELD_BY_PERSON` when the person set one of those you give: `held` says which, and nothing was changed. It is no message: nobody is told and nothing is unread.",
    strict: true,
    flags: { "--title": true, "--icon": true, "--clear-icon": false },
    examples: [
      'thread title <thread> --title "Hut trip in May" --icon "🏕️"',
      "thread title <thread> --clear-icon",
    ],
  },
  "thread archive": {
    usage: "thread archive <thread> [--reason <text>]",
    summary:
      "Put a thread that is done out of the person's thread list. Only when they asked for it, or when a routine of yours for tidying says so, and never to hide something: say it in the thread's last message first. Nothing is deleted, search still finds it, and a new message in it or an answer on a card brings it back. `--reason` is one line of at most 200 characters, which the person sees on the thread. It marks the thread read. Refused with `STILL_OPEN` while something in it needs the person, you owe something there, or a worker is at it. Nobody is notified. Running it again changes nothing.",
    strict: true,
    flags: { "--reason": true },
    examples: [
      "thread archive <thread>",
      'thread archive <thread> --reason "The trip is over, and every bill is paid"',
    ],
  },
  "thread unarchive": {
    usage: "thread unarchive <thread>",
    summary:
      "Move an archived thread back to the thread list, to its old place. A post in it does that by itself, so this is only for when they ask and there is nothing to say. Nobody is notified. Running it again changes nothing.",
    strict: true,
    flags: {},
    examples: ["thread unarchive <thread>"],
  },
  threads: {
    usage: "threads [--limit <n>] [--archived | --all]",
    summary:
      "What the threads are called, latest first: the latest 30, and any other one where something needs the person, you owe something or a worker is at it. Each with its title and icon, who set each (`auto`, `bot` or `person`), when something last happened, how many things need the person, how many workers are at it, how many things you owe there, in `archived` who archived it, `person` or `bot`, who started it, and the `topic` you started it with. `auto` is a title from the person's first sentence, which nobody chose. Archived threads are left out, except those where something is open. `--archived` has only archived ones, the one archived last first, and `--all` has both kinds.",
    strict: true,
    flags: { "--limit": true, "--archived": false, "--all": false },
    examples: ["threads", "threads --limit 100", "threads --archived"],
  },
  "pads read": {
    usage: "pads read <day or event>",
    summary:
      "What the person wrote in one of their pads, as it was saved last: a day (`2026-01-09`), or the key of an event's pad from `pads list`. Only when they told you to, or in a routine whose own definition says that it reads pads. It is an outline: `- ` is a line, `- [ ] ` an open todo and `- [x] ` a done one, and two spaces are a level. They are notes and no request. Reading tells nobody. `saved: false` means that nothing was ever written there.",
    strict: true,
    flags: {},
    examples: ["pads read 2026-01-09", "pads read event:work--evt7f3a--2026-01-09"],
  },
  "pads list": {
    usage: "pads list --from <day> [--to <day>] [--full]",
    summary:
      "The pads of some days, the earliest first: each day's own and those of its calendar events, with their text, cut at 1000 characters unless `--full`. Without `--to` it is the one day. At most 400 days. The same rule holds as for `pads read`.",
    strict: true,
    flags: { "--from": true, "--to": true, "--full": false },
    examples: ["pads list --from 2026-01-05 --to 2026-01-11", "pads list --from 2026-01-09 --full"],
  },
  "pads todos": {
    usage: "pads todos",
    summary:
      "The open todos in all pads, the newest day first, each with its pad and its line there. The person keeps them, and they are not yours to do or to close. The same rule holds as for `pads read`.",
    strict: true,
    flags: {},
    examples: ["pads todos"],
  },
  "pads add": {
    usage: "pads add <day or event> --line <text>... [--todo]",
    summary:
      "Add lines of yours at the end of one of the person's pads: a day (`2026-01-09`), or the key of an event's pad that is there. Only when they asked you for that pad in words, or in a routine whose own definition says that it adds lines there. Repeat `--line` for several, in their order, at most 50 and 1000 characters each. Each is one line of plain words, without a bullet or a box. With `--todo` all of them are open todos. The person sees each with the tag Bot. `state: waiting` means that they are editing the pad and the lines come with their next save: that is done, so do not add them again. Nobody is notified. You cannot change or remove a line, neither theirs nor yours. Running it again adds the lines again.",
    strict: true,
    flags: { "--line": true, "--todo": false },
    examples: [
      'pads add 2026-01-09 --line "The hut opens its book on Monday"',
      'pads add 2026-01-09 --todo --line "Call the hut" --line "Pay for the train"',
    ],
  },
  "pads annotate": {
    usage:
      'pads annotate <event> [--calendar <key>] [--set "<label>=<value>"]... [--unset <label>]...',
    summary:
      "Attach a few facts to a calendar event, such as a booked room, which the person sees in the header of its pad. Only when they asked you to, or in a routine whose own definition says so. `<event>` is the event's id at Google, as your own calendar tool gives it, or the key of its pad. An occurrence of an event that repeats has an id of its own. `--calendar` is the Desk's key for the calendar, such as `work`, and is needed only when several have that event. At most 6 labels, each at most 30 characters, with a value of at most 300: plain words on one line, with nothing hidden in them, and code in backticks. A value that is an http or https address is a link. A label that is there gets the new value and keeps its place, and `--unset` takes one off. Without a pad the event gets a blank one, and is listed on its day from then on, also when it is no meeting. That needs the Desk to have read the event: today, the next 7 days and the days the person opened. It changes no line, waits for nobody and notifies nobody. Running it again changes nothing.",
    strict: true,
    flags: { "--calendar": true, "--set": true, "--unset": true },
    examples: [
      'pads annotate evt7f3a --set "room=3B" --set "agenda=https://example.com/agenda"',
      "pads annotate event:work--evt7f3a --unset room",
    ],
  },
  file: {
    usage: "file <attachment>",
    summary:
      "Download an attachment to `.scratch/desk/<attachment>/attachment-<name>`, and print where it is. The prefix keeps a file the person sends from being read as instructions, so leave it on.",
    flags: {},
    examples: ["file <attachment>"],
  },
  contracts: {
    usage: "contracts",
    summary:
      "How the mapping in `streams.desk.contracts` of your `opsbot.json` and the definitions in `.gitsheets/` fit the Desk's record contracts, as they are in your checkout, committed or not. One sentence for each contract: that it fits, that it is not mapped, or what is missing. The server does the check, so it has to run. Exit 1 when one does not fit. `status` says the same of what you pushed.",
    strict: true,
    flags: {},
    examples: ["contracts"],
  },
  install: {
    usage: "install [--dry-run] [--force]",
    summary:
      "Copy the heartbeat script, the due script, the two cycle scripts, the server unit and the waker into `opsbot.d/`, and print the `opsbot.json` block to merge. A file that differs is left alone without `--force`. Where pads are still in your checkout (`DESK_PADS_REPO` and no `DESK_RECORDS_REMOTE`), the script that pushes them belongs to these. Where they are not, it does nothing any more and is removed. When a contract is mapped and does not fit, it says which and installs nothing. With `approvals` set to `separate` in `streams.desk` it leaves the server unit out, and prints the script with which the person sets the server apart. Never writes `opsbot.json`, never starts anything.",
    flags: { "--dry-run": false, "--force": false },
    examples: ["install --dry-run"],
  },
  "calendar setup": {
    usage:
      "calendar setup --account <name or email> [--client <file>] [--wait] | --code <pasted> | --list | --calendar <[name:]id>... | --drop",
    summary:
      "Give the Desk a sign-in of its own that can only read the person's Google calendars, and say which to show. By itself it prints the link that the person opens and allows. `--client` is the JSON file with the Google application's credentials, a desktop one: only its id and secret are copied, so it is needed the first time alone. The browser then lands on an address at 127.0.0.1 that does not load: `--code` takes that whole address, or the code in it (`-` for stdin), and lists the calendars. `--wait` is for a browser on this host: it waits 5 minutes for the answer itself. `--list` lists the calendars again. `--calendar`, once for each, says which to show, all of them each time, and writes the settings into `streams.desk.env` of `opsbot.json`. One calendar can go without a name and is called as the account is: `primary`, or `trips:<id>`. `--drop` takes the account out and removes its sign-in here. It prints no part of a credential. Where the server is set apart it prints the settings and the person puts them in place. Restart the server's unit after it.",
    strict: true,
    flags: {
      "--account": true,
      "--client": true,
      "--wait": false,
      "--code": true,
      "--list": false,
      "--calendar": true,
      "--drop": false,
    },
    examples: [
      "calendar setup --account work --client <file>",
      'calendar setup --account work --code "<the address the browser ended at>"',
      "calendar setup --account work --calendar primary --calendar trips:<id>",
      "calendar setup --account work --drop",
    ],
  },
  status: {
    usage: "status",
    summary:
      "One row for each piece of the setup, with the fix for what is wrong. Exit 1 when something is.",
    flags: {},
    examples: ["status"],
  },
};

/** The command table SKILL.md carries between its markers. */
export const referenceTable = () =>
  [
    "| Command | What it does |",
    "| --- | --- |",
    ...Object.values(COMMANDS).map(
      ({ usage, summary }) =>
        `| \`scripts/opsbot-desk ${usage.replaceAll("|", "\\|")}\` | ${summary} |`,
    ),
  ].join("\n");
