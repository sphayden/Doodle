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
  voteFirstWord,
} from "./fixtures/game";

test("reloading mid-drawing resumes the same seat without rejoining", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await drawStroke(b.page, 0);

    await b.page.reload();
    // Back on the drawing screen with no join form, still one seat named Bo.
    await expect(byId(b.page, ids.drawing)).toBeVisible();
    await expect(byId(b.page, ids.joinGate)).toHaveCount(0);
    await expect(byId(b.page, ids.submit)).toBeEnabled(); // own strokes restored, so not blank
    await expect(byId(a.page, ids.away)).toHaveCount(0);
  } finally {
    await closeAll(a.context, b.context);
  }
});

for (const action of [ids.joinGame, ids.createGame]) {
  test(`the ended-game ${action} action returns home without the dead code`, async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("doodle:token:ABCD", "expired-resume-token"));
    await page.goto("/r/ABCD");
    await expect(page.getByRole("heading", { name: "That game ended" })).toBeVisible();
    await byId(page, action).click();
    await expect(byId(page, ids.landing)).toBeVisible();
    await expect(byId(page, ids.code)).toHaveValue("");
  });
}
