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

// Partial D58 coverage: keyboard gallery navigation, Escape, focus restoration, AI caption as alt text.
test("results gallery works from the keyboard and restores focus", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 3, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await drawStroke(a.page, 0);
    await drawStroke(b.page, 2);
    await submitDrawing(a.page);
    await submitDrawing(b.page);
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 20_000 });

    const tile = byId(a.page, ids.gallery).first();
    await tile.focus();
    await a.page.keyboard.press("Enter");
    const dialog = byId(a.page, ids.galleryDialog);
    await expect(dialog).toBeVisible();
    // The AI judge's caption is the drawing's accessible description.
    await expect(dialog.getByRole("img").first()).toHaveAccessibleName(/drawing\. .+/);
    await a.page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(tile).toBeFocused();
  } finally {
    await closeAll(a.context, b.context);
  }
});
