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

// User flow: you can't peek at others' drawings until you've submitted yours; a watcher sees them live.
// The wire-level guarantee (no strokes sent to unsubmitted drawers) is covered by the server's Vitest tests.
test("drawings stay hidden until you submit; watchers see them live", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  const w = await newPlayer(browser);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await joinRoom(w.page, code, "Wren");
    await byId(w.page, ids.watch).click();
    await expect(byId(w.page, ids.watch)).toBeChecked();
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    for (const p of [a, b]) await voteFirstWord(p.page); // watchers don't vote

    await drawStroke(a.page, 0);
    await drawStroke(b.page, 1);
    await expect(byId(b.page, ids.live)).toHaveCount(0); // Bo hasn't submitted: nothing to peek at
    await expect(byId(w.page, ids.live).filter({ hasText: "Ada" })).toBeVisible(); // the watcher sees Ada live

    await submitDrawing(a.page);
    await expect(byId(a.page, ids.live).filter({ hasText: "Bo" })).toBeVisible(); // Ada, now submitted, sees Bo's
    await expect(byId(b.page, ids.live)).toHaveCount(0); // Bo still hidden from others' drawings
    await submitDrawing(b.page);
    await expect(byId(b.page, ids.results)).toBeVisible({ timeout: 20_000 });
  } finally {
    await closeAll(a.context, b.context, w.context);
  }
});
