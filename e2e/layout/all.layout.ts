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
 * Writes <dir>/<project>/all-NN-name.png.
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
    // Landscape continues through voting, results and game over too.

    for (const p of [a, c]) {
      await byId(p.page, ids.submit).click();
      await byId(p.page, ids.submitConfirm).click();
    }
    await expect(byId(a.page, ids.judging)).toBeVisible({ timeout: 120_000 });
    await shot(a.page, "18-voting");
    // Each eligible voter opens drawings, picks 1st (and 2nd), then casts. Short timeouts keep it quick.
    const castBallot = async (page: Page, shotPick: boolean) => {
      const picks = [ids.first, ids.second];
      const tiles = byId(page, ids.gallery);
      const count = await tiles.count();
      for (let i = 0; i < count && picks.length; i++) {
        await tiles
          .nth(i)
          .click({ timeout: 3_000 })
          .catch(() => undefined);
        const button = byId(page, picks[0]!);
        if (await button.isEnabled({ timeout: 1_000 }).catch(() => false)) {
          if (shotPick && picks.length === 1) await shot(page, "19-voting-pick");
          await button.click({ timeout: 2_000 }).catch(() => undefined);
          picks.shift();
        }
        await byId(page, ids.galleryClose)
          .click({ timeout: 1_500 })
          .catch(() => undefined);
      }
      await byId(page, ids.galleryClose)
        .click({ timeout: 1_000 })
        .catch(() => undefined);
    };
    await castBallot(a.page, true);
    for (const p of [b, c, d]) await castBallot(p.page, false);
    // Hold the last voter's cast back so "Ballot cast." stays on screen long enough to capture.
    for (const p of [a, b]) {
      const ballot = byId(p.page, ids.ballot);
      if (await ballot.isEnabled({ timeout: 1_500 }).catch(() => false))
        await ballot.click({ timeout: 2_000 }).catch(() => undefined);
    }
    await safe("ballot-cast", async () => {
      await expect(byId(a.page, ids.ballotCast)).toBeVisible({ timeout: 5_000 });
      await shot(a.page, "20-voting-cast");
    });
    {
      const ballot = byId(c.page, ids.ballot);
      if (await ballot.isEnabled({ timeout: 1_500 }).catch(() => false))
        await ballot.click({ timeout: 2_000 }).catch(() => undefined);
    }
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 90_000 });
    await shot(a.page, "21-results", 1500);
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 90_000 });
    await shot(a.page, "22-game-over", 1500);
    await shot(c.page, "25-game-over-guest", 300);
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

test("AI judging and unscored results", async ({ browser }, info) => {
  test.setTimeout(300_000);
  const out = join(dir!, info.project.name);
  mkdirSync(out, { recursive: true });
  const options = {
    viewport: info.project.use.viewport ?? { width: 1440, height: 900 },
    hasTouch: info.project.use.hasTouch,
    isMobile: info.project.use.isMobile,
  };
  const shot = async (page: Page, name: string, wait = 1500) => {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: join(out, "all-" + name + ".png") });
  };
  // "unscored" needs a server started with MOCK_JUDGE_HEALTH=down (LAYOUT_JUDGE_DOWN=1 marks that run).
  for (const mode of ["ai", "unscored"] as const) {
    if (mode === "unscored" && process.env.LAYOUT_JUDGE_DOWN !== "1") continue;
    const players = await Promise.all([0, 1, 2].map(() => newPlayer(browser, options)));
    const [a, b, c] = players as [(typeof players)[0], (typeof players)[0], (typeof players)[0]];
    const name = mode === "ai" ? "27-ai-judging" : "26-results-unscored";
    try {
      const code = await createRoom(a.page, "Mira");
      await joinRoom(b.page, code, "Jonah");
      if (mode === "ai") await joinRoom(c.page, code, "Priya");
      await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: mode === "ai" ? "ai" : "players" });
      await byId(a.page, ids.start).click();
      if (mode === "unscored") await byId(a.page, ids.confirm).click({ timeout: 5_000 });
      const active = mode === "ai" ? [a, b, c] : [a, b];
      for (const p of active) await voteFirstWord(p.page);
      for (const [k, p] of active.entries()) {
        await expect(byId(p.page, ids.canvas).last()).toBeVisible({ timeout: 20_000 });
        await drawStroke(p.page, k);
        await byId(p.page, ids.submit).click();
        await byId(p.page, ids.submitConfirm).click();
      }
      if (mode === "ai") {
        await expect(byId(a.page, ids.aiJudging)).toBeVisible({ timeout: 60_000 });
        await shot(a.page, name, 300);
      }
      await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 90_000 });
      if (mode === "unscored") await shot(a.page, name);
    } catch (error) {
      console.log("state " + name + " skipped: " + String(error).split("\n")[0]);
    } finally {
      await closeAll(...players.map((p) => p.context));
    }
  }
});

for (const winners of [2, 3]) {
  test(`scored results with ${winners === 2 ? "two" : "three"} tied winners`, async ({ browser }, info) => {
    const name = winners === 2 ? "all-28-results-tie" : "all-29-results-tie3";
    const out = join(dir!, info.project.name);
    mkdirSync(out, { recursive: true });
    const { viewport, hasTouch, isMobile } = info.project.use;
    const names = ["Mira", "Jonah", "Priya", "Theo"];
    const players = await Promise.all(names.map(() => newPlayer(browser, { viewport, hasTouch, isMobile })));
    const host = players[0]!.page;
    try {
      const code = await createRoom(host, names[0]!);
      for (const [i, player] of players.entries()) {
        if (i) await joinRoom(player.page, code, names[i]!);
      }
      await chooseSettings(host, { [ids.rounds]: 1, [ids.judgeMode]: "players" });
      await startGame(host);
      for (const { page } of players) await voteFirstWord(page);
      for (const [i, { page }] of players.entries()) await drawStroke(page, i);

      // Submission time breaks equal scores. Let all four drawings share the server cutoff.
      await expect(byId(host, ids.playerJudging)).toBeVisible({ timeout: 120_000 });
      const entries = await Promise.all(
        players.map(({ page }) => page.locator('[data-pick="own"]').getAttribute("data-entry-id")),
      );
      // Two leaders get two firsts each. For three leaders, each gets one first
      // and one second, and Theo lets the voting deadline pass without voting.
      const ballots: [number, number][] =
        winners === 2
          ? [
              [1, 2],
              [0, 3],
              [0, 3],
              [1, 2],
            ]
          : [
              [1, 2],
              [2, 0],
              [0, 1],
            ];
      for (const [i, [first, second]] of ballots.entries()) {
        const { page } = players[i]!;
        await page.locator(`[data-entry-id="${entries[first]}"]`).click();
        await byId(page, ids.first).click();
        await page.locator(`[data-entry-id="${entries[second]}"]`).click();
        await byId(page, ids.second).click();
        await byId(page, ids.ballot).click();
      }
      await expect(host.locator('.result-coleads [data-rank="1"]:visible')).toHaveCount(winners, {
        timeout: 90_000,
      });
      await host.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
      // Capture any content below the fold as well.
      if (await host.evaluate(() => document.documentElement.scrollHeight > innerHeight)) {
        await host.screenshot({
          path: join(out, `${name}-full.png`),
          animations: "disabled",
          fullPage: true,
        });
      }
    } finally {
      await closeAll(...players.map(({ context }) => context));
    }
  });
}
