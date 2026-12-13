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

async function castBallot(page: Page) {
  await expect(byId(page, ids.playerJudging)).toBeVisible({ timeout: 20_000 });
  const tiles = byId(page, ids.gallery);
  await expect(tiles).toHaveCount(4);
  // Open each tile; your own drawing can't be picked, so pick 1st then 2nd from the others.
  let picked = 0;
  for (let i = 0; i < 4 && picked < 2; i++) {
    await tiles.nth(i).click();
    const button = byId(page, picked === 0 ? ids.first : ids.second);
    await expect(button).toBeVisible();
    if (await button.isEnabled()) {
      await button.click();
      picked++;
    } else {
      await byId(page, ids.galleryClose).click();
    }
  }
  expect(picked).toBe(2);
  await byId(page, ids.ballot).click();
  await expect(byId(page, ids.ballotCast)).toBeVisible();
}

test("four players vote 1st and 2nd; scores are the 2/1 points received", async ({ browser }) => {
  const players = await Promise.all([0, 1, 2, 3].map(() => newPlayer(browser)));
  const pages = players.map((p) => p.page);
  try {
    const code = await createRoom(pages[0]!, "P1");
    for (const [i, page] of pages.slice(1).entries()) await joinRoom(page, code, `P${i + 2}`);
    await chooseSettings(pages[0]!, { [ids.rounds]: 1, [ids.judgeMode]: "players" });
    await startGame(pages[0]!);
    for (const page of pages) await voteFirstWord(page);
    for (const [i, page] of pages.entries()) await drawStroke(page, i % 4);
    for (const page of pages) await submitDrawing(page);
    await castBallot(pages[0]!);
    // While the vote is open others see turnout, never tallies.
    await expect(byId(pages[1]!, ids.turnout)).toBeVisible();
    await expect(byId(pages[1]!, ids.tally)).toHaveCount(0);
    for (const page of pages.slice(1)) await castBallot(page);

    await expect(byId(pages[0]!, ids.results)).toBeVisible({ timeout: 20_000 });
    // 4 ballots × (2 + 1) = 12 points handed out in total.
    const rows = await byId(pages[0]!, ids.result).allInnerTexts();
    const points = rows.map((row) => Number(/(\d+)\s*pts?/.exec(row)?.[1] ?? 0));
    expect(points.reduce((sum, n) => sum + n, 0)).toBe(12);
  } finally {
    await closeAll(...players.map((p) => p.context));
  }
});
