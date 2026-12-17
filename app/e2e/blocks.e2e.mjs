/**
 * End-to-end check of the block editor in the browser demo (in-memory project).
 *
 *   pnpm --filter @prompti/app build && pnpm --filter @prompti/app preview   (port 4173)
 *   CHROME_PATH=/path/to/chrome node app/e2e/blocks.e2e.mjs
 *
 * Renames, adds, undoes, deletes and moves blocks with real mouse and keyboard input and
 * checks the spec text after each step. Screenshots go to $SHOTS (default: the temp folder).
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const SHOTS = process.env.SHOTS ?? tmpdir();
const URL = process.env.APP_URL ?? "http://localhost:4173";
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(m.text()); });
await page.goto(URL);
await page.getByText("Open project folder").click();
await page.waitForTimeout(800);

const source = async () => {
  await page.getByRole("tab", { name: "Source (read only)" }).click();
  const text = await page.locator(".source").innerText();
  await page.getByRole("tab", { name: "Blocks" }).click();
  await page.waitForTimeout(500);
  return text.replace(/^\d+\n?/gm, "");
};
const failed = [];
const report = (label, ...values) => {
  console.log(label, ...values);
  if (values.some((v) => v === false)) failed.push(label);
};
const status = async () => (await page.locator(".statusbar").innerText()).trim();

// 1. rename the component "Backend" by editing its name field
const nameField = page.locator(".blocklyEditableField", { hasText: /^Backend$/ }).first();
await nameField.click();
await page.waitForTimeout(200);
await page.keyboard.press("Control+A");
await page.keyboard.type("Server");
await page.keyboard.press("Enter");
await page.waitForTimeout(600);
await page.screenshot({ path: join(SHOTS, "e1.png") });
let src = await source();
report("1 rename:", src.includes("component Server {"), src.includes("needs: Server.restapi"), src.includes("communicates Frontend.LoginButton -> Server.restapi"));

// 2. drag a new task from the palette onto the canvas
await page.locator(".blocklyToolboxCategory", { hasText: "Structure" }).click();
await page.waitForTimeout(400);
const flyoutTask = page.locator(".blocklyFlyout .blocklyDraggable").first();
const box = await flyoutTask.boundingBox();
await page.mouse.move(box.x + 20, box.y + 12);
await page.mouse.down();
await page.mouse.move(box.x + 300, box.y + 400, { steps: 12 });
await page.mouse.move(box.x + 620, box.y + 560, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(800);
src = await source();
report("2 new task:", src.includes("task new_task {"), "| status:", await status());
await page.screenshot({ path: join(SHOTS, "e2.png") });

// 3. undo the new task
await page.getByRole("button", { name: /Undo/ }).click();
await page.waitForTimeout(500);
src = await source();
report("3 undo:", !src.includes("task new_task"), src.includes("component Server {"));

// 4. delete LoginButton: select it and press Delete
await page.locator(".tree-row.kind-component", { hasText: /^▸?▾?\s*◆\s*LoginButton/ }).first().click();
await page.waitForTimeout(500);
const login = page.locator(".blocklyEditableField", { hasText: /^LoginButton$/ }).first();
const lb = await login.boundingBox();
await page.mouse.click(lb.x - 30, lb.y + lb.height / 2); // the block, left of its name
await page.keyboard.press("Delete");
await page.waitForTimeout(700);
src = await source();
report("4 delete:", !src.includes("LoginButton"), "| problems:", (await page.locator(".problems").count()) === 0 ? "none" : await page.locator(".problems").innerText());
await page.screenshot({ path: join(SHOTS, "e4.png") });

// 5. drag the component "restapi" out of Server into the task frontend_ui, below Frontend
await page.getByRole("tab", { name: "Blocks" }).click();
await page.locator(".tree-row.kind-component", { hasText: /Frontend$/ }).first().click();
await page.waitForTimeout(500);
const blockOf = (name) => page.locator(".blocklyDraggable", { has: page.locator(".blocklyEditableField", { hasText: new RegExp(`^${name}$`) }) }).last();
await page.locator(".tree-row.kind-component", { hasText: /restapi$/ }).first().click();
await page.waitForTimeout(500);
const rest = await blockOf("restapi").boundingBox();
const frontend2 = await blockOf("Frontend").boundingBox();
const grab = { x: rest.x + 12, y: rest.y + 14 };
await page.mouse.move(grab.x, grab.y);
await page.mouse.down();
await page.mouse.move(grab.x + 40, grab.y + 40, { steps: 8 });
await page.mouse.move(frontend2.x + 12, frontend2.y + frontend2.height + 14, { steps: 20 });
await page.waitForTimeout(200);
await page.mouse.up();
await page.waitForTimeout(800);
src = await source();
const moved = /task frontend_ui \{[\s\S]*component restapi \{/.test(src);
report("5 move:", moved, "| status:", await status());
await page.screenshot({ path: join(SHOTS, "e5.png") });

// 6. drag a new component from the palette onto the canvas
const dragFromFlyout = async (category, index, to, grabAt = { x: 14, y: 12 }) => {
  await page.locator(".blocklyToolboxCategory", { hasText: category }).click();
  await page.waitForTimeout(400);
  const b = await page.locator(".blocklyFlyout .blocklyDraggable").nth(index).boundingBox();
  await page.mouse.move(b.x + grabAt.x, b.y + grabAt.y);
  await page.mouse.down();
  await page.mouse.move(b.x + 300, b.y + 200, { steps: 10 });
  await page.mouse.move(to.x + grabAt.x, to.y + grabAt.y, { steps: 15 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(800);
};
const canvas = await page.locator(".blocklySvg").first().boundingBox();
const restBox = await blockOf("restapi").boundingBox();
await dragFromFlyout("Structure", 1, { x: restBox.x, y: restBox.y + restBox.height });
src = await source();
report("6 new component:", src.includes("component NewComponent {"), "| status:", await status());
await page.screenshot({ path: join(SHOTS, "e6.png") });

// 7. drag a desc field into the new component (it has no text yet)
await page.locator(".tree-row.kind-component", { hasText: /NewComponent/ }).first().click();
await page.waitForTimeout(500);
const comp = await blockOf("NewComponent").boundingBox();
await dragFromFlyout("Fields", 0, { x: comp.x + 16, y: comp.y + 40 });
src = await source();
report("7 field in new component:", /component NewComponent \{\n\s*desc: ""\n\s*\}/.test(src), "| status:", await status());
await page.screenshot({ path: join(SHOTS, "e7.png") });

// 8. type a description into the empty field
const newComp = blockOf("NewComponent");
const field = newComp.locator(".blocklyEditableField").nth(1);
await field.click();
await page.waitForTimeout(300);
await page.keyboard.type("Created in the block editor");
await page.mouse.click(canvas.x + canvas.width - 60, canvas.y + canvas.height - 60);
await page.waitForTimeout(800);
src = await source();
report("8 typed description:", /component NewComponent \{\n\s*desc: "Created in the block editor"\n\s*\}/.test(src), "| status:", await status());
await page.screenshot({ path: join(SHOTS, "e8.png") });

// 9. connections overview
await page.getByRole("tab", { name: "Connections" }).click();
await page.waitForTimeout(300);
await page.screenshot({ path: join(SHOTS, "e9.png") });

console.log("errors:", JSON.stringify(errors));
await browser.close();
if (errors.length > 0 || failed.length > 0) {
  console.log("FAILED:", failed.join(", "));
  process.exitCode = 1;
}
