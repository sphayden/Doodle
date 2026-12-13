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

// Milestone 1 definition of done: a full game in two tabs with the mock judge.
test("two players play a full one-round game with the mock judge @phone", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Mira");
    await joinRoom(b.page, code, "Jonah");
    await expect(byId(a.page, ids.seat)).toHaveCount(2);

    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);

    await voteFirstWord(a.page);
    await voteFirstWord(b.page);

    await expect(byId(a.page, ids.drawing)).toBeVisible();
    await expect(byId(b.page, ids.drawing)).toBeVisible();
    await drawStroke(a.page, 0);
    await drawStroke(b.page, 1);
    await submitDrawing(a.page);
    await submitDrawing(b.page);

    // Mock judge → results with both drawings ranked → game over.
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 20_000 });
    await expect(byId(b.page, ids.results)).toBeVisible();
    await expect(byId(a.page, ids.result)).toHaveCount(2);
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 20_000 });
    await expect(byId(b.page, ids.gameOver)).toBeVisible();
    await expect(byId(a.page, ids.standingsRow)).toHaveCount(2);
    // 2/1 scoring: the judge acts as one voter, so the totals are 2 and 1.
    const totals = await byId(a.page, ids.standingsRow).allInnerTexts();
    expect(totals.join(" ")).toMatch(/2\s*pts?/);
    expect(totals.join(" ")).toMatch(/1\s*pts?/);
    // Rematch goes straight to the word vote in the same room (D51)…
    await byId(a.page, ids.rematch).click();
    await expect(byId(a.page, ids.wordVote)).toBeVisible();
    await expect(byId(b.page, ids.wordVote)).toBeVisible();
    expect(a.page.url()).toContain(`/r/${code}`);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await drawStroke(a.page, 0);
    await drawStroke(b.page, 1);
    await submitDrawing(a.page);
    await submitDrawing(b.page);
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 30_000 });
    // …and Back to lobby returns everyone to this room's lobby.
    await byId(a.page, ids.lobby).click();
    await expect(byId(a.page, ids.lobbyScreen)).toBeVisible();
    await expect(byId(b.page, ids.lobbyScreen)).toBeVisible();
  } finally {
    await closeAll(a.context, b.context);
  }
});
