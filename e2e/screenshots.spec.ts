import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  byId,
  chooseSettings,
  closeAll,
  createRoom,
  drawStroke,
  ids,
  joinRoom,
  newPlayer,
  startGame,
  submitDrawing,
  voteFirstWord,
} from "./fixtures/game";

/**
 * Screenshot harness, not a test of behaviour. Runs only when SHOTS_DIR is set:
 *   SHOTS_DIR=/workspace/doodle-rebuild-shots pnpm test:e2e screenshots --project desktop --project phone
 * Captures the key screens at the project viewport (1280x800 desktop, 390x844 phone).
 */
const dir = process.env.SHOTS_DIR;
test.skip(!dir, "set SHOTS_DIR to capture screenshots");

test("capture key screens @phone", async ({ browser }, info) => {
  const out = join(dir!, info.project.name);
  mkdirSync(out, { recursive: true });
  const viewport = info.project.use.viewport ?? { width: 1280, height: 800 };
  const options = { viewport, hasTouch: info.project.use.hasTouch, isMobile: info.project.use.isMobile };
  const a = await newPlayer(browser, options);
  const b = await newPlayer(browser, options);
  const c = await newPlayer(browser, options);
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(out, `${name}.png`), fullPage: false });
  try {
    await a.page.goto("/");
    await expect(byId(a.page, ids.landing)).toBeVisible();
    await shot(a.page, "01-landing");
    const code = await createRoom(a.page, "Mira");
    await joinRoom(b.page, code, "Jonah");
    await joinRoom(c.page, code, "Priya");
    await shot(c.page, "02-join-done-lobby-guest");
    await shot(a.page, "03-lobby-host");
    await byId(a.page, ids.settings).click();
    await expect(byId(a.page, ids.settingsSheet)).toBeVisible();
    await shot(a.page, "04-lobby-settings");
    await byId(a.page, ids.settingsClose).click();
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "players" });
    await startGame(a.page);
    await expect(byId(a.page, ids.wordVote)).toBeVisible();
    await shot(a.page, "05-word-vote");
    for (const p of [a, b, c]) await voteFirstWord(p.page);
    await expect(byId(a.page, ids.drawing)).toBeVisible();
    await drawStroke(a.page, 0);
    await drawStroke(b.page, 2);
    await shot(a.page, "06-drawing");
    await submitDrawing(b.page);
    await drawStroke(b.page, 0).catch(() => undefined);
    await b.page.waitForTimeout(800);
    await shot(b.page, "07-drawing-submitted-watching");
    await submitDrawing(a.page);
    await drawStroke(c.page, 4);
    await submitDrawing(c.page);
    await expect(byId(a.page, ids.judging)).toBeVisible({ timeout: 20_000 });
    await shot(a.page, "08-judging");
    for (const p of [a, b, c]) {
      const tiles = byId(p.page, ids.gallery);
      for (let i = 0; i < 3; i++) {
        await tiles.nth(i).click();
        const first = byId(p.page, ids.first);
        if (await first.isEnabled()) {
          if (p === a) await shot(a.page, "08b-judging-pick");
          await first.click();
          break;
        }
        await byId(p.page, ids.galleryClose).click();
      }
      await byId(p.page, ids.ballot).click();
    }
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 30_000 });
    await a.page.waitForTimeout(600);
    await shot(a.page, "09-results");
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 30_000 });
    await shot(a.page, "10-game-over");
  } finally {
    await closeAll(a.context, b.context, c.context);
  }
});
