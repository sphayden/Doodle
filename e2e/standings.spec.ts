import { expect, test } from "@playwright/test";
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

const pts = (text: string) => Number(/(\d+)\s*pts?/.exec(text)?.[1] ?? NaN);

// D58: cumulative standings across three rounds. The mock judge is one voter
// casting a 1st (2 pts) and a 2nd (1 pt) pick, so each 2-drawing round hands out 3.
test("three rounds accumulate 2/1 points into the final standings", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 3, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    let running = 0;
    for (let round = 1; round <= 3; round++) {
      await voteFirstWord(a.page);
      await voteFirstWord(b.page);
      await drawStroke(a.page, 0);
      await drawStroke(b.page, 2);
      await submitDrawing(a.page);
      await submitDrawing(b.page);
      await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 20_000 });
      const roundPoints = (await byId(a.page, ids.result).allInnerTexts()).map(pts);
      expect(roundPoints.sort()).toEqual([1, 2]);
      running += 3;
    }
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 20_000 });
    const totals = (await byId(a.page, ids.standingsRow).allInnerTexts()).map(pts);
    expect(totals).toHaveLength(2);
    expect(totals[0]! + totals[1]!).toBe(running);
    expect(totals[0]!).toBeGreaterThanOrEqual(totals[1]!); // ordered by total
  } finally {
    await closeAll(a.context, b.context);
  }
});
