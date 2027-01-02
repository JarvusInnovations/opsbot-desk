---
status: in-progress
depends: []
specs:
  - specs/principles.md
  - specs/model.md
  - specs/architecture.md
---

# Plan: Chat

## Scope

The first usable slice: a person and their bot talk in threads on the Desk, beside whatever chat tool they use today.

In: the server, the conversation store, the phone-first client with the chat screen (Chats only), the thread view, the drop box with attachments, live steps with Stop and fix-and-resend, read marks, search over messages, install to the home screen, push, and the kit skill that joins the bot's loop (heartbeat script, wake file, post command, unit template).

Out: any structure on a thread (plan `structure`); the daily list and Today (plan `today`); artifacts and agent runs (plan `work-pages`); every extension.

## Implements

- `specs/architecture.md`: Shape; the conversation store; the heartbeat script, wake file, post command and service unit rows of the loop table; Distribution.
- `specs/model.md`: Thread, without links to outside conversations and without structure.
- `specs/principles.md`: 1, 8, 10, 11.

## Approach

1. Server: one process, one SQLite file, attachments on disk. Routes for threads, messages, attachments, read marks, search, a live update stream, and push subscription.
2. Identity from the private network's own headers. A request without them is refused.
3. Client: chat list, thread view, drop box. Phone first, the same app at desktop widths with the thread in a side panel. The interaction and visual design follow the mock this repository will carry in `design/` (plan step 0: commit the mock and its design notes).
4. Loop side, as a kit skill in `skills/`: a heartbeat script that reads unseen person messages and prints check items addressed to their thread; the server appends to the wake file on each; a post command for live steps, answers and cards that refuses to continue a stopped message.
5. Run it beside the person's existing chat with the bot. Nothing about the existing chat changes.

Decisions: [0001 two stores](../specs/decisions/0001-two-stores.md).

## Validation

- [ ] A message typed on a phone reaches the bot's next check as an item addressed to its thread, and the bot's reply appears in that thread without a reload.
- [x] A message with three attachments, two of them images, arrives with all three readable by the bot.
- [x] While the bot works, its steps appear as they happen. Stop ends the run: the post command refuses the next step, and the stopped message offers fix-and-resend.
- [x] A finished run collapses to one line with its duration and step count.
- [ ] With the page closed, a reply produces a push notification that opens its thread.
- [x] Search finds a word in a message from an earlier thread.
- [ ] A request from outside the private network is refused.
- [ ] A deployment with only the kit installs the skill, starts the unit and passes the checks above with no other service.
- [x] The nightly integrity check runs and its result lands on the Desk.
- [x] A backup taken through the store's backup call restores to a working Desk with its threads and attachments.
- [x] The repository's checks pass in CI.

## Risks / unknowns

- **Push on a home-screen web app** differs by phone platform. Test on a real phone of each kind early.
- **Stop is cooperative.** It ends the run at the bot's next post, not mid-tool. The page must say what was and was not done.
- **Backups.** The conversation store is outside the repository. The slice documents what the host must back up.

## Notes

The slice is built. The plan stays `in-progress` because four boxes need things a build machine does not have. Each closes at the first deployment:

- **A message typed on a phone.** The whole way round passes in a browser at phone size, with the loop's own scripts (`e2e/src/round-trip.test.ts`). It has not been done on a phone.
- **Push that opens its thread.** A real push went from the server through a browser vendor's push service to desktop Chrome with the page closed, and carries its thread's address (`bun run test:push` in `e2e/`). Tapping it was not checked, and neither was a phone of either kind.
- **A request from outside the private network.** Every route, the page included, refuses a request without the allowed identity, and the server binds only to loopback. It has not run behind a real private network's proxy.
- **A deployment with only the kit.** A throwaway bot made with the kit's `init` accepts the scripts, lists a message once and renders both units in a dry run. The units have not run under systemd.

### After the security review

An independent review of the slice found the foundations sound and listed fixes, which are in. The box on the nightly check was weak: with a damaged database nothing was recorded, pushed or backed up. It was checked again with damaged pages and with a store that takes no writes (`server/test/store-safety.test.ts`), and stays ticked.

**Hardening, for later.** Person and bot are told apart by convention only: any process on the host can send the identity header to the loopback port. The fix is to run the server as another user than the bot, and to let the proxy reach it over a Unix socket, or a port the bot's user cannot open. The bot then keeps its credential as the only way in. Approvals wait for this, and for a record of their own.

Also left for later:

- **Pin actions by commit.** The workflows name actions by their version tag.
- **Two advisories in `glob`** (GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3), which comes with `@fastify/static`. Read in its source: it calls `glob` in one place, at registration, to list files when `wildcard` is off. The server registers it with `serve: false`, which never gets there, and no request does. Update when `@fastify/static` does.

Learned on the way:

- Bun's `node:sqlite` has SQLite's real online backup call, which `bun:sqlite` does not. The store uses both drivers for that reason, and both come with Bun.
- `web-push` 4 works on Bun for signing, encrypting and sending.
- A browser vendor's push service answered 410, "gone", for subscriptions a few seconds old in about a third of the runs, then took the same push up to 20 seconds later. The server retries before it forgets a device.
- Bun's HTTP server does not close idle connections by itself when Fastify asks it to, so the server closes them all, after giving open streams a moment to end.
- The live updates follow a house style that was still a draft (JarvusInnovations/agent-skills#67, at `e00db40`). Compare them again when it is merged.
