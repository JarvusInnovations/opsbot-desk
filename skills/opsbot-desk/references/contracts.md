# Your records and the Desk's contracts

Read this when you set the Desk up, when `status` says that a contract does not fit, and before you change a sheet that is mapped.

The Desk works on your own records: it reads your tasks where they are, in your repository, and writes a Done onto the task itself. There is nothing to sync and nothing to tell it. For that it has to know which of your sheets holds tasks, and what your fields are called. That is the **mapping**. What the Desk counts on in each record is a **contract**.

- [Adopt the contracts](#adopt-the-contracts)
- [The mapping](#the-mapping)
- [The contracts](#the-contracts)
- [What a sheet's definition may not have](#what-a-sheets-definition-may-not-have)
- [How the two of you work on one record](#how-the-two-of-you-work-on-one-record)
- [Move from `records sync`](#move-from-records-sync)

## Adopt the contracts

Compare each contract below with what you keep already, and choose:

- **You keep such records.** Map them, and add the fields that are missing to the sheet's definition.
- **You keep them in another shape.** Convert them, or map what fits.
- **You have none.** Take the definition from `templates/sheets/` of this skill as it is: `tasks.toml`, `streams.toml`, `projects.toml` or `daily-lists.toml` goes to `.gitsheets/` in your repository. The two for pads are there to read. The server makes those itself.

Then, for each: write the mapping, run `contracts`, which checks your checkout before anything is committed, commit both and push. `status` says how it stands on the server, which reads what was pushed. A contract you do not map turns off its part of the Desk, and the rest works.

The Desk imports nothing and converts nothing. That is yours to do.

The server needs a remote to clone your repository from, and a token for it. *Let the Desk read your records* in SKILL.md has the steps.

## The mapping

It is `contracts` in `streams.desk` of your `opsbot.json`, at the root of your repository. The server reads it from what was pushed.

```json
{
  "streams": {
    "desk": {
      "contracts": {
        "task": {
          "sheet": "todo",
          "fields": { "state": "status", "page": "url", "rank": null },
          "states": { "open": ["open", "waiting"], "done": "done" },
          "needs_person": { "status": "open", "owner": ["sam", "both"] }
        },
        "stream": { "sheet": "streams" }
      }
    }
  }
}
```

| Key | What it says |
| --- | --- |
| `sheet` | The name of your sheet: `.gitsheets/<name>.toml` |
| `fields` | Your name for a field of the contract, where it is another one. A field that is not listed goes by the contract's name. `null` says that your sheet has none, which only an optional field can |
| `states` | Your words for the contract's states, where they are others. With several, the first is the one the Desk writes. A record in a state that is not listed is not shown |
| `needs_person` | Only for tasks: which open ones need your person. All of it has to hold. For each of your own fields, by your name for it: a value, a list of values of which one has to hold, or `{"present": true}` or `{"present": false}`. Without it every open task does. A rule that is more than this, write into a field of your own and name that |

## The contracts

*Needed* is a field that your sheet has to have. *The Desk writes* is all it ever writes: every other field stays as you left it.

### `task`

What the person must do or decide.

| Field | | What it is | The Desk writes |
| --- | --- | --- | --- |
| `id` | needed | Plain letters, digits and `._/@+=-`, one for each record | |
| `title` | needed | One line | |
| `state` | needed | `open` or `done` | `done`, at a Done |
| `done_note` | needed | The person's words with a Done | with it, or after it |
| `done_on` | | The day of the Done | with it |
| `due` | | A day, or a time with its zone | |
| `page` | | An `https` address where it can be read | |
| `rank` | | A number. The lower one is first among those due at the same time | |
| `thread` | | The thread it is talked about in: `<thread>`, or `<thread>#<message>` | when the person starts a thread from it |
| `project`, `stream` | | Where it belongs: one of the two, or neither. Nothing shows them yet | |

**When the person marks one as done** it is done: closed in your repository, with their note. Do what follows from it in your own records: the next date of a task that repeats, what waited on it. Where you find that it is not done, open it again and say why in the thread.

A sheet that wants another field once a task is done, such as the day it was closed, has to have that mapped to `done_on`. The Desk cannot fill in any other, and a Done on such a task is refused.

### `stream`

A standing part of the person's life or work. It never ends. Read by nothing yet.

| Field | | What it is | The Desk writes |
| --- | --- | --- | --- |
| `id` | needed | | with a new one |
| `name` | needed | | with a new one |
| `chats` | needed | The threads that belong straight to it, as upkeep | when a thread is filed or taken out |
| `summary`, `summary_at` | | One line on how it stands, and when it was last kept. Yours to keep | |

### `project`

A piece of work that ends. It lives in one stream at most. Read by nothing yet.

| Field | | What it is | The Desk writes |
| --- | --- | --- | --- |
| `id`, `name` | needed | | with a new one |
| `stream` | | The id of its stream, if any | with a new one |
| `done_when` | needed | One sentence that can be checked | with a new one, and when the person changes it |
| `state` | needed | `moving`, `waiting` or `finished`. Yours to keep true | `finished` |
| `evidence` | needed | What settled it and where to see it. Filled once it is finished | with `finished` |
| `chats` | needed | The threads that belong to it | when one is put in or taken out |
| `external` | | A link or a key to it in another system | |

### `daily_list`

Your order for one day. Read by nothing yet.

| Field | | What it is | The Desk writes |
| --- | --- | --- | --- |
| `date` | needed | The day | |
| `items` | needed | In order: each has `item`, which is `card:<id>` or `<sheet>:<id>`, and can have `why` | |
| `released_at` | needed | When you released it. Without it the list is a draft | |
| `put_down` | needed | What the person put down for the day, each with `item` and `at` | at a Not now |

### `day_note` and `event_pad`

The person's own notes for a day and for an event. They are not mapped: the server makes their sheets on a branch of their own, `desk/pads` unless `DESK_PADS_BRANCH` names another. Read them with `pads read`, `pads list` and `pads todos`, on the person's word or in a routine that says so.

| Contract | Fields |
| --- | --- |
| `day_note` | `date`, `lines`, `open_todos`, `body` |
| `event_pad` | `id`, `calendar`, `event`, `first_start`, `start`, `title`, `cancelled`, `lines`, `open_todos`, `body`, `annotations` |

`annotations` is a list, each with a `label` and a `value`. You set them with `pads annotate`, and never in the file:

| Limit | |
| --- | --- |
| How many | 6 |
| A label | 30 characters, without `=` |
| A value | 300 characters |
| Both | One line, with nothing hidden in it: no line break, no tab and no character that cannot be seen |

## What a sheet's definition may not have

The server runs nothing that comes out of your repository. gitsheets can run expressions that are in a definition, so the Desk does not use a sheet that has any:

- an expression in `path` or `title`. Plain fields and day folders are fine: `${{ state }}/${{ id }}`, `${{ date: YYYY/MM }}/${{ id }}`.
- a `sort` that is code. `true` and lists of fields are fine.
- `checks`, `rollup` or `implements`, and a rollup that another sheet makes from this one.

`contracts` and `status` say which of them it is.

A record that does not fit is left out of the list, and `status` counts those: one with no id or no title, one that is not where its `path` says, a link in place of a file.

**A record with a plain TOML day, a local time, or a number such as `1.0` is not written.** gitsheets would write that value another way, and the Desk promises to leave your fields as they are. Keep days as strings, as the definitions here do.

## How the two of you work on one record

- **The Desk pulls** when your cycle ends, before each write, and every two minutes. So a task you add is in the person's list once you have pushed it.
- **Each thing the person does is one commit**, with them as its author, pushed at once. Its message ends with `Desk-Act:` and `Desk-Record:`.
- **You hear of it at your next check**, one item for each: key `desk:record:<sheet>:<id>:change:<act>`, with `changed`, from what and to what. It did not wake you, and asks for nothing by itself. A change to a pad gives no item.
- **Where both of you wrote the same field at about the same time, the person's stands.** You get an item for that too, with the key ending in `:overruled`: what you had written, and what stands. Do not write yours again over it. Where it matters, say so in a thread.
- **Your own sync has to bring the person's commits in before it pushes.** With the kit that is `"repo_sync": "sync"`, and the `root` of each mapped sheet among `repo_sync_paths`. When your rebase stops on a record that the person changed as well, keep theirs, and put your change on top of it again only in the fields they did not write.

## Move from `records sync`

`records sync`, `records list`, `record closed`, `record changed`, `record link` and `record unlink` go with the next release. So does the Done that reaches you as an item to act on. Until then they work as before for a sheet that is not mapped, and each says that it goes.

1. Map your tasks, as above. Put the rule by which you chose what to sync into `needs_person`.
2. Run `contracts`, commit, push, and look at `status`.
3. Take `records sync` out of your routines. For a mapped sheet it does nothing.
4. When you close, rename or link a task, write your record and push. The card that is its face follows.
