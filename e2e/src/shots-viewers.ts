import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { packed } from "../../server/test/pack.ts";
import { DESKTOP, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what opens over the chat, at both widths, light and dark.
 *   bun src/shots-viewers.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-viewers.ts <directory>");
mkdirSync(into, { recursive: true });

const STYLE = `:root { color-scheme: light dark; --ink: #182022; --page: #f6f3ea; --bar: #b54900 }
@media (prefers-color-scheme: dark) { :root { --ink: #eaeeed; --page: #17140e; --bar: #e07f36 } }
body { margin: 0; padding: 1.5rem; background: var(--page); color: var(--ink); font: 1rem/1.5 system-ui }
td { padding: .3rem 1rem .3rem 0 } i { display: block; height: .8rem; background: var(--bar) }`;
const HEAD = '<!doctype html><meta name="viewport" content="width=device-width">';
const ROWS = `const fares = [["Tuesday", 49], ["Wednesday", 59], ["Friday", 119], ["Sunday", 89]];
document.querySelector("table").innerHTML = fares.map(([day, fare]) =>
  \`<tr><td>\${day}<td>\${fare}<td width="40%"><i style="width:\${fare / 1.2}%"></i>\`).join("");`;

const desk = await startDesk();
try {
  const drawer = await desk.page({ viewport: { width: 800, height: 600 } });
  const draw = async (name: string, sun: number) => {
    await drawer.setContent(
      `<style>*{margin:0}</style><svg width="800" height="600"><rect width="800" height="600" fill="#9fb8c4"/><circle cx="${sun}" cy="150" r="60" fill="#f1e2b0"/><path d="M0 400 200 220 400 380 560 250 800 420V600H0z" fill="#4f5b5e"/><path d="M0 480Q400 380 800 500V600H0z" fill="#1b7443"/></svg>`,
    );
    return desk.file(name, Buffer.from(await drawer.screenshot()) as Buffer<ArrayBuffer>);
  };
  const report = `${HEAD}<title>Report</title><style>${STYLE}</style><h1>Hut report</h1><p>Eight beds are left for the second weekend.</p><table></table><script>${ROWS}</script>`;
  const files = [
    await draw("hut-morning.png", 200),
    await draw("hut-noon.png", 400),
    await draw("hut-evening.png", 650),
    await desk.file("hut-report.html", report),
  ];
  const sent = await fetch(`${desk.direct}/api/bot/pages`, {
    method: "POST",
    headers: { authorization: `Bearer ${desk.token}` },
    body: packed("Night train fares", {
      "index.html": `${HEAD}<link rel="stylesheet" href="site.css"><h1>Night train fares</h1><table></table><p><a href="how.html">How these were found</a></p><script src="rows.js"></script>`,
      "how.html": `${HEAD}<link rel="stylesheet" href="site.css"><p>By hand.</p>`,
      "site.css": STYLE,
      "rows.js": ROWS,
    }),
  });
  const { id } = (await sent.json()) as { id: string };
  const text = "Three pictures of the hut, a report, and the fares to sort through.";
  const { thread } = await desk.startThread({ title: "Hut trip in May", text, files, page: id });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await desk.page({ viewport });
      await page.emulateMedia({ colorScheme });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${colorScheme}.png`) });
      await page.goto(`${desk.url}/chat/${thread}`);
      const card = page.getByRole("link", { name: /^Night train fares/ });
      await card.waitFor();
      await page.waitForLoadState("networkidle").catch(() => {});
      await shot("page-card");
      const views: [string, () => Promise<void>][] = [
        ["image-viewer", () => page.getByRole("link", { name: "hut-noon.png" }).click()],
        ["html-viewer", () => page.getByRole("link", { name: /hut-report/ }).click()],
        ["page-viewer", () => card.click()],
      ];
      for (const [name, open] of views) {
        await open();
        const shown = name === "image-viewer" ? "dialog button img" : "dialog iframe";
        await page.locator(shown).waitFor({ state: "visible" });
        await page.waitForTimeout(300);
        await shot(name);
        if (name === "image-viewer") {
          await page.getByRole("button", { name: "Zoom in" }).click();
          await shot("image-viewer-zoomed");
        }
        await page.getByRole("button", { name: /^Close/ }).click();
        await page.locator("dialog").waitFor({ state: "detached" });
      }
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
