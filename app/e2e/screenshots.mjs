/**
 * Takes the screenshots of the README from the browser demo (in-memory example project).
 *
 *   pnpm --filter @prompti/app build && pnpm --filter @prompti/app preview   (port 4173)
 *   CHROME_PATH=/path/to/chrome node app/e2e/screenshots.mjs
 *
 * The pictures go to docs/images/.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "images");
const URL_ = process.env.APP_URL ?? "http://localhost:4173";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
const wait = (ms = 600) => page.waitForTimeout(ms);

await page.goto(URL_);
await wait();
await shot("start");

await page.getByText("Open project folder").click();
await wait(1000);
await page.locator(".tree-row.kind-component", { hasText: /restapi/ }).first().click();
await wait();
// zoom out a little (mouse wheel over the canvas), then centre the task again
const canvas = await page.locator(".blocklySvg").first().boundingBox();
await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
for (let i = 0; i < 1; i++) {
  await page.mouse.wheel(0, 120);
  await wait(200);
}
await page.locator(".tree-row.kind-component", { hasText: /restapi/ }).first().click();
await wait();
await shot("blocks");

await page.locator(".blocklyToolboxCategory", { hasText: "Fields" }).click();
await wait();
await shot("palette");
await page.keyboard.press("Escape");
await page.locator(".blocklyToolboxCategory", { hasText: "Fields" }).click();
await wait(300);

await page.getByRole("tab", { name: "Connections" }).click();
await wait();
await shot("connections");

await page.locator(".tree-row", { hasText: /backend_api/ }).first().click();
await wait();
await page.getByRole("tab", { name: /^Prompt/ }).click();
await wait();
await shot("prompt");

await page.getByRole("tab", { name: /^Source/ }).click();
await wait();
await shot("source");

await browser.close();
