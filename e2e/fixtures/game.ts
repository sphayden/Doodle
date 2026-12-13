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

/** Draws a short zig-zag stroke inside the canvas with mouse or touch-equivalent pointer events. */
export async function drawStroke(page: Page, offset = 0) {
  const canvas = byId(page, ids.canvas);
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no bounding box");
  const x = box.x + box.width * (0.25 + offset * 0.1);
  const y = box.y + box.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) {
    await page.mouse.move(x + step * box.width * 0.03, y + (step % 2 ? 1 : -1) * box.height * 0.08, {
      steps: 2,
    });
  }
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

/**
 * Records every Socket.IO frame a page receives, so tests can assert on what
 * the server actually sent (the UI hiding something is not enough).
 */
export function recordFrames(page: Page) {
  const frames: { at: number; text: string }[] = [];
  page.on("websocket", (socket) => {
    socket.on("framereceived", (frame) => {
      const text = typeof frame.payload === "string" ? frame.payload : frame.payload.toString("utf8");
      frames.push({ at: Date.now(), text });
    });
  });
  // Socket.IO starts on HTTP long-polling before upgrading; record those payloads too.
  page.on("response", (response) => {
    if (!response.url().includes("/socket.io/") || response.request().method() !== "GET") return;
    void response
      .text()
      .then((text) => frames.push({ at: Date.now(), text }))
      .catch(() => undefined);
  });
  return frames;
}
