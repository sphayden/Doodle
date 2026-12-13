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

// User flow: you can't peek at others' drawings until you've submitted yours.
// The wire-level guarantee (no strokes sent to unsubmitted drawers) is covered by the server's Vitest integration tests.
test("other drawings stay hidden until you submit, then appear", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await drawStroke(a.page, 0);
    await submitDrawing(a.page);
    await drawStroke(b.page, 1);
    await expect(byId(b.page, ids.live)).toHaveCount(0);
    await submitDrawing(b.page);
    await expect(byId(b.page, ids.live).or(byId(b.page, ids.results))).not.toHaveCount(0);
  } finally {
    await closeAll(a.context, b.context);
  }
});
