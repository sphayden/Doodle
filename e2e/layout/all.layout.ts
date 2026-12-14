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
  voteFirstWord,
} from "../fixtures/game";

/**
 * All-screens screenshot harness for layout-final (not part of the e2e suite).
 *   LAYOUT_SHOTS_DIR=/workspace/doodle-rebuild-shots/final PW_SYSTEM_CHROME=1 \
 *     pnpm exec playwright test -c playwright.layout.config.ts all
 * Writes <dir>/<project>/all-NN-name.png. Landscape captures the pre-game and drawing states only.
 */
const dir = process.env.LAYOUT_SHOTS_DIR;
test.skip(!dir, "set LAYOUT_SHOTS_DIR to capture layout screenshots");

test.setTimeout(420_000);
test("all screens", async ({ browser }, info) => {
  const out = join(dir!, info.project.name);
  mkdirSync(out, { recursive: true });
  const options = {
    viewport: info.project.use.viewport ?? { width: 1440, height: 900 },
    hasTouch: info.project.use.hasTouch,
    isMobile: info.project.use.isMobile,
  };
  const landscape = info.project.name === "landscape";
  const players = await Promise.all([0, 1, 2, 3].map(() => newPlayer(browser, options)));
  const [a, b, c, d] = players as [
    (typeof players)[0],
    (typeof players)[0],
    (typeof players)[0],
    (typeof players)[0],
  ];
  const shot = async (page: Page, name: string, wait = 400) => {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: join(out, "all-" + name + ".png") });
  };
  const safe = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      console.log("shot " + label + " skipped: " + String(error).split("\n")[0]);
    }
  };
  try {
    await a.page.goto("/");
    await expect(byId(a.page, ids.landing)).toBeVisible();
    await shot(a.page, "01-home");

    const code = await createRoom(a.page, "Mira");
    await b.page.goto("/r/" + code);
    await expect(byId(b.page, ids.joinGate)).toBeVisible();
    await shot(b.page, "02-join-gate");
    await joinRoom(b.page, code, "Jonah");
    await joinRoom(c.page, code, "Priya");
    await shot(a.page, "03-lobby-host");
    await shot(c.page, "04-lobby-guest");

    await safe("settings", async () => {
      await byId(a.page, ids.settings).click();
      await expect(byId(a.page, ids.settingsSheet)).toBeVisible();
      await shot(a.page, "05-settings-sheet");
      await byId(a.page, ids.settingsClose).click();
    });
    await safe("share", async () => {
      await byId(a.page, ids.share).click();
      await expect(byId(a.page, ids.shareMenu)).toBeVisible();
      await shot(a.page, "06-share-dialog");
      await a.page.keyboard.press("Escape");
      await expect(byId(a.page, ids.shareMenu)).toBeHidden();
    });
    await safe("players", async () => {
      await byId(a.page, ids.hostMenu).first().click();
      await shot(a.page, "07-players-menu");
      await a.page.keyboard.press("Escape");
    });
    await safe("missing", async () => {
      await d.page.goto("/r/ZZZZ");
      await expect(byId(d.page, ids.roomMissing)).toBeVisible({ timeout: 10_000 });
      await shot(d.page, "08-room-not-found");
    });

    await safe("takeover", async () => {
      const token = await b.page.evaluate((room) => sessionStorage.getItem("doodle:token:" + room), code);
      const tab = await b.context.newPage();
      await tab.goto("/");
      await tab.evaluate(([room, value]) => sessionStorage.setItem("doodle:token:" + room, value ?? ""), [
        code,
        token,
      ] as const);
      await tab.goto("/r/" + code);
      await expect(byId(tab, ids.takeoverPrompt)).toBeVisible({ timeout: 10_000 });
      await shot(tab, "09-play-here");
      await tab.close();
      await b.page.reload();
      await expect(byId(b.page, ids.lobbyScreen)).toBeVisible({ timeout: 10_000 });
    });

    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "players" });
    await startGame(a.page);
    await expect(byId(a.page, ids.wordVote)).toBeVisible();
    await shot(a.page, "10-word-vote");
    await voteFirstWord(a.page);
    await shot(a.page, "11-word-voted");
    for (const p of [b, c]) await voteFirstWord(p.page);
    await safe("reveal", async () => {
      await expect(byId(a.page, ids.reveal)).toBeVisible({ timeout: 15_000 });
      await shot(a.page, "12-word-reveal", 200);
    });
    for (const p of [a, b, c]) await expect(byId(p.page, ids.canvas).last()).toBeVisible({ timeout: 20_000 });
    for (const [i, p] of [a, b, c].entries()) await drawStroke(p.page, i);
    await shot(a.page, "13-drawing");

    await safe("watcher", async () => {
      await d.page.goto("/r/" + code);
      await expect(byId(d.page, ids.joinGate)).toBeVisible();
      await byId(d.page, ids.nickname).fill("Theo");
      await byId(d.page, ids.join).click();
      await expect(byId(d.page, ids.watcher)).toBeVisible({ timeout: 10_000 });
      await shot(d.page, "14-watcher-late-join");
    });
    await safe("submit-dialog", async () => {
      await byId(b.page, ids.submit).click();
      await expect(byId(b.page, ids.submitDialog)).toBeVisible();
      await shot(b.page, "15-submit-dialog");
      await byId(b.page, ids.submitConfirm).click();
      await expect(byId(b.page, ids.submitted)).toBeVisible();
    });
    await shot(b.page, "16-submitted-watching");
    await safe("reconnect", async () => {
      await a.context.setOffline(true);
      await expect(byId(a.page, ids.offline).or(byId(a.page, ids.reconnecting))).toBeVisible({
        timeout: 20_000,
      });
      await shot(a.page, "17-connection-lost", 1500);
      await a.context.setOffline(false);
      await expect(byId(a.page, ids.offline)).toBeHidden({ timeout: 20_000 });
    });
    if (landscape) return;

    for (const p of [a, c]) {
      await byId(p.page, ids.submit).click();
      await byId(p.page, ids.submitConfirm).click();
    }
    await expect(byId(a.page, ids.judging)).toBeVisible({ timeout: 120_000 });
    await shot(a.page, "18-voting");
    const tiles = byId(a.page, ids.gallery);
    for (let i = 0; i < 4; i++) {
      await tiles.nth(i).click();
      if (
        await byId(a.page, ids.first)
          .isEnabled()
          .catch(() => false)
      ) {
        await shot(a.page, "19-voting-pick");
        await byId(a.page, ids.first).click();
        break;
      }
      await byId(a.page, ids.galleryClose)
        .click()
        .catch(() => undefined);
    }
    await byId(a.page, ids.galleryClose)
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    for (const p of [a, b, c, d]) {
      const t = byId(p.page, ids.gallery);
      for (let i = 0; i < 4; i++) {
        await t
          .nth(i)
          .click()
          .catch(() => undefined);
        const first = byId(p.page, ids.first);
        if (await first.isEnabled().catch(() => false)) {
          await first.click();
          break;
        }
        await byId(p.page, ids.galleryClose)
          .click({ timeout: 2_000 })
          .catch(() => undefined);
      }
      await byId(p.page, ids.galleryClose)
        .click({ timeout: 1_000 })
        .catch(() => undefined);
      await byId(p.page, ids.ballot)
        .click({ timeout: 3_000 })
        .catch(() => undefined);
    }
    await safe("ballot-cast", async () => {
      await expect(byId(a.page, ids.ballotCast)).toBeVisible({ timeout: 5_000 });
      await shot(a.page, "20-voting-cast");
    });
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 90_000 });
    await shot(a.page, "21-results", 1500);
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 90_000 });
    await shot(a.page, "22-game-over", 1500);
    await safe("gallery-dialog", async () => {
      await byId(a.page, ids.gallery).first().click();
      await expect(byId(a.page, ids.galleryDialog)).toBeVisible();
      await shot(a.page, "23-gallery-dialog");
      await byId(a.page, ids.galleryClose).click();
    });
    await safe("back-lobby", async () => {
      await byId(a.page, ids.lobby).click();
      await expect(byId(a.page, ids.lobbyScreen)).toBeVisible();
      await shot(a.page, "24-lobby-after-game");
    });
  } finally {
    await closeAll(...players.map((p) => p.context));
  }
});
