import { expect, test } from "@playwright/test";
import {
  byId,
  chooseSettings,
  closeAll,
  createRoom,
  ids,
  joinRoom,
  newPlayer,
  startGame,
} from "./fixtures/game";

// Approved-plan acceptance: word voting "including a tied vote".
test("a tied word vote shows the tie overlay and both clients reveal the same server pick", async ({
  browser,
}) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await expect(byId(a.page, ids.word)).toHaveCount(4);
    await expect(byId(b.page, ids.word)).toHaveCount(4);
    await byId(a.page, ids.word).nth(0).click();
    await byId(b.page, ids.word).nth(1).click();
    await expect(byId(a.page, ids.tie)).toBeVisible();
    await expect(byId(b.page, ids.tie)).toBeVisible();
    const chosenA = await byId(a.page, ids.chosen).innerText();
    const chosenB = await byId(b.page, ids.chosen).innerText();
    expect(chosenA.trim()).not.toBe("");
    expect(chosenA).toBe(chosenB);
  } finally {
    await closeAll(a.context, b.context);
  }
});
