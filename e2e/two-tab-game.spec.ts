import { expect, test } from "@playwright/test";
import {
  byId,
  chooseSettings,
  createRoom,
  drawStroke,
  ids,
  joinRoom,
  newTabs,
  startGame,
  submitDrawing,
  voteFirstWord,
} from "./fixtures/game";

// Milestone 1 definition of done: a full game in two tabs of one browser with the mock judge.
// Runs on desktop and on the phone project (real touch drawing there).
test("two tabs play a full game with the mock judge @phone", async ({ browser }, info) => {
  const { viewport, hasTouch, isMobile } = info.project.use;
  const { context, pages } = await newTabs(browser, 2, { viewport, hasTouch, isMobile });
  const [a, b] = pages as [(typeof pages)[0], (typeof pages)[0]];
  try {
    const code = await createRoom(a, "Mira");
    await joinRoom(b, code, "Jonah");
    await expect(byId(a, ids.seat)).toHaveCount(2);

    await chooseSettings(a, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a);

    await voteFirstWord(a);
    await voteFirstWord(b);

    await expect(byId(a, ids.drawing)).toBeVisible();
    await expect(byId(b, ids.drawing)).toBeVisible();
    await drawStroke(a, 0);
    await drawStroke(b, 1);
    await submitDrawing(a);
    await submitDrawing(b);

    // Mock judge → results with both drawings ranked → game over.
    await expect(byId(a, ids.results)).toBeVisible({ timeout: 20_000 });
    await expect(byId(b, ids.results)).toBeVisible();
    await expect(byId(a, ids.result)).toHaveCount(2);
    await expect(byId(a, ids.gameOver)).toBeVisible({ timeout: 20_000 });
    await expect(byId(b, ids.gameOver)).toBeVisible();
    await expect(byId(a, ids.standingsRow)).toHaveCount(2);
    // Rematch goes straight to the word vote in the same room (D51)…
    await byId(a, ids.rematch).click();
    await expect(byId(a, ids.wordVote)).toBeVisible();
    await expect(byId(b, ids.wordVote)).toBeVisible();
    expect(a.url()).toContain(`/r/${code}`);
    await voteFirstWord(a);
    await voteFirstWord(b);
    await drawStroke(a, 0);
    await drawStroke(b, 1);
    await submitDrawing(a);
    await submitDrawing(b);
    await expect(byId(a, ids.gameOver)).toBeVisible({ timeout: 30_000 });
    // …and Back to lobby returns everyone to this room's lobby.
    await byId(a, ids.lobby).click();
    await expect(byId(a, ids.lobbyScreen)).toBeVisible();
    await expect(byId(b, ids.lobbyScreen)).toBeVisible();
    await expect(byId(a, ids.lastGame)).toBeVisible();
    await expect(byId(b, ids.lastGame)).toBeVisible();
  } finally {
    await context.close();
  }
});
