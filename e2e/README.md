# The browser tests

They drive the built page in a real browser, against a real server. What can be told without a browser is tested in `server/` and `client/`, where a test takes milliseconds.

## Running them

```bash
bun run build                         # the page, from the root of the repository. The tests use what was built last.
cd e2e
bun test src/latest.test.ts           # one file
bun test src/latest.test.ts -t glides # one test
bun run test                          # builds, and then runs all, several files at a time
```

## How they are laid out

- **A file is about one part of the page.** It starts one server and one browser in `beforeAll` and keeps them for all its tests. Each test has threads and pages of its own, and `afterEach` closes the pages.
- **Files run side by side**, one process for each core. Each has its own port, data directory and browser, so no file may count on another.
- **CI runs four groups at once**, each on a machine of its own. The group of a test follows from its name, so every test is in exactly one:

  | Group | Tests |
  | --- | --- |
  | `phone` | Whose name has “phone” in it, and not “desktop” |
  | `desktop` | Whose name has “desktop” in it |
  | `rest` | All others |
  | `pads-in-checkout` | The files of pads once more, with pads kept in the bot's own checkout |

  `bun run test:phone` and so on run one group.
- **`Main flows` is the check to require.** It passes when every group did, and keeps its name when the groups change.

## Adding a test that stays fast

1. **Ask first whether it needs a browser.** Layout, focus, keys, touch, scrolling, the browser's own rules, and a page that follows the server live do. What a function returns, what a component draws and what a route answers do not.
2. **Put things in place through the store or the bot's API**, as with `desk.app.store` and `desk.post`. Use the page only for what the test is about.
3. **Never wait for time to pass.** Wait for what the person would see: `waitFor`, `waitForFunction`, `waitForResponse`. A look at something right after a click, with no wait, fails now and then: another page, the title and the focus follow a moment later.
4. **Move the page's clock where the product waits.** An answer is held for six seconds so that it can be undone. Make the page with `desk.page({ clock: true })`. Then `sendNow(page)` sends what is held, and `passUndo(page)` lets the time pass after an Undo and returns what the page sent, which should be nothing. `page.clock.runFor` does the same for anything else with a timer.
5. **Run it at both widths only where the width matters**, and say “on a phone” or “on a desktop” in its name. That puts it in its group.
6. **Do not hide a test that fails now and then behind a retry.** Most of those here were real: a key or a scroll that came a moment before the page was ready for it.
