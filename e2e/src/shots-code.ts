import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of code that is copied: a command on a step for the person, and code in a message, on a phone
 * in dark and on a desktop in light.
 *   bun src/shots-code.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-code.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk();
try {
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "What do I run?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  await desk.post(thread, {
    text: "Only you can save it. Then `bin/map check` says whether it works:\n\n```sh\nbin/map check --token\nbin/map draw\n```",
    cards: [
      {
        kind: "step",
        title: "Save the token on the host",
        why: "The `map` job waits for it.",
        how: [
          "On the host run `install -m 600 /dev/stdin ~/.config/example/token-file`.",
          "Paste the token, press Enter, then Ctrl+D.",
        ],
      },
    ],
  });
  for (const [name, viewport, dark] of [
    ["390-dark", PHONE, true],
    ["1280-light", { ...DESKTOP, width: 1280 }, false],
  ] as const) {
    const page = await desk.page({ viewport, dark });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }),
    );
    await page.goto(`${desk.url}/chat/${thread}`);
    const shot = (what: string) => page.screenshot({ path: join(into, `${what}-${name}.png`) });
    const command = page.locator("li code", { hasText: "install" }).last();
    await command.waitFor();
    await page.waitForTimeout(400);
    // A finger has no hover, so there the control comes with the copy.
    await (dark ? command.tap() : command.hover({ position: { x: 300, y: 6 } }));
    await shot("step");
    if (!dark) {
      await page.getByRole("button", { name: /^Copy: install/ }).click();
      await shot("step-copied");
    }
    const block = page.locator("pre code");
    await (dark ? block.tap() : block.hover());
    await shot("message");
  }
} finally {
  await desk.close();
}
