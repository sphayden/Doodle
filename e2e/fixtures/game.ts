import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { ids } from "../../apps/web/src/testids";

export { ids };

export const byId = (page: Page, id: string) => page.getByTestId(id);

/** One isolated browser context per player: separate sessionStorage, cookies and sockets. */
export async function newPlayer(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  return { context, page };
}

export async function closeAll(...contexts: BrowserContext[]) {
  await Promise.all(contexts.map((context) => context.close()));
}

export async function createRoom(page: Page, nickname: string): Promise<string> {
  await page.goto("/");
  await expect(byId(page, ids.landing)).toBeVisible();
  await byId(page, ids.nickname).fill(nickname);
  await byId(page, ids.create).click();
  await expect(byId(page, ids.lobbyScreen)).toBeVisible();
  const match = /\/r\/([A-Z0-9]+)/.exec(page.url());
  if (!match?.[1]) throw new Error(`No room code in ${page.url()}`);
  return match[1];
}

export async function joinRoom(page: Page, code: string, nickname: string) {
  await page.goto(`/r/${code}`);
  await expect(byId(page, ids.joinGate)).toBeVisible();
  await byId(page, ids.nickname).fill(nickname);
  await byId(page, ids.join).click();
  await expect(byId(page, ids.lobbyScreen)).toBeVisible();
}

/** Host-only: open the settings sheet, press one segmented choice per entry, close. */
export async function chooseSettings(host: Page, choices: Record<string, string | number>) {
  await byId(host, ids.settings).click();
  const sheet = byId(host, ids.settingsSheet);
  await expect(sheet).toBeVisible();
  for (const [group, value] of Object.entries(choices)) {
    const button = byId(host, `${group}-${value}`);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  await byId(host, ids.settingsClose).click();
  await expect(sheet).toBeHidden();
}

export async function startGame(host: Page) {
  const start = byId(host, ids.start);
  await expect(start).toBeEnabled();
  await start.click();
}

export async function voteFirstWord(page: Page) {
  await expect(byId(page, ids.wordVote)).toBeVisible();
  await byId(page, ids.word).first().click();
}

/** Two tabs of ONE browser profile: separate sessionStorage, so two independent players. */
export async function newTabs(
  browser: Browser,
  count: number,
  options: Parameters<Browser["newContext"]>[0] = {},
) {
  const context = await browser.newContext(options);
  const pages: Page[] = [];
  for (let i = 0; i < count; i++) pages.push(await context.newPage());
  return { context, pages };
}

/** Draws a short zig-zag stroke inside the canvas. Uses real touch events on touch devices, the mouse otherwise. */
export async function drawStroke(page: Page, offset = 0) {
  const canvas = byId(page, ids.canvas);
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no bounding box");
  const x = box.x + box.width * (0.25 + offset * 0.1);
  const y = box.y + box.height * 0.4;
  const points = Array.from({ length: 13 }, (_, step) => ({
    x: x + step * box.width * 0.03,
    y: y + (step % 2 ? 1 : -1) * box.height * 0.08,
  }));
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points[0]!] });
    for (const point of points.slice(1))
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    return;
  }
  await page.mouse.move(points[0]!.x, points[0]!.y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 2 });
  await page.mouse.up();
}

/** Submit is final: the UI asks "Submit and watch?" first. */
export async function submitDrawing(page: Page) {
  const submit = byId(page, ids.submit);
  await expect(submit).toBeEnabled();
  await submit.click();
  await byId(page, ids.submitConfirm).click(); // the "Submit" button inside the "Submit and watch?" dialog
  await expect(byId(page, ids.submitted)).toBeVisible();
}
