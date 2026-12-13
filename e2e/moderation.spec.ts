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

// Approved decision #17: host "Hide for everyone"; plus a player's local hide.
test("host hides a drawing for everyone; a player hides one on their own screen only", async ({
  browser,
}) => {
  const a = await newPlayer(browser); // host
  const b = await newPlayer(browser);
  const c = await newPlayer(browser);
  const w = await newPlayer(browser); // control viewer
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await joinRoom(c.page, code, "Cy");
    await joinRoom(w.page, code, "Wren");
    await byId(w.page, ids.watch).click();
    await expect(byId(w.page, ids.watch)).toBeChecked();
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    for (const p of [a, b, c]) await voteFirstWord(p.page);
    await drawStroke(a.page, 0);
    await drawStroke(c.page, 2);
    await submitDrawing(a.page);
    await submitDrawing(c.page);
    await drawStroke(b.page, 1); // Bo is still drawing

    const bTileFor = (page: typeof a.page) => byId(page, ids.live).filter({ hasText: "Bo" });
    // Host hides Bo's live drawing for everyone.
    await expect(bTileFor(a.page)).toBeVisible();
    await bTileFor(a.page).getByTestId(ids.hide).click();
    await expect(bTileFor(c.page).getByTestId(ids.liveHidden)).toBeVisible();
    await expect(bTileFor(a.page).getByTestId(ids.liveHidden)).toBeVisible();
    // Non-hosts never get the "Hide for everyone" control.
    await expect(byId(c.page, ids.hide)).toHaveCount(0);

    // Cy hides Ada's (the host's) drawing on Cy's screen only.
    const hostTile = (page: typeof a.page) => byId(page, ids.live).filter({ hasText: "Ada" });
    await hostTile(c.page).getByTestId(ids.localHide).click();
    await expect(hostTile(c.page)).toContainText("Hidden on your screen");
    // The same drawing stays visible for another viewer.
    await expect(hostTile(w.page)).toBeVisible();
    await expect(hostTile(w.page)).not.toContainText("Hidden");
  } finally {
    await closeAll(a.context, b.context, c.context, w.context);
  }
});
