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
  recordFrames,
  startGame,
  submitDrawing,
  voteFirstWord,
} from "./fixtures/game";

const strokeEvents = /"canvas:(frame|baseline)"/;

test("a drawer receives no other strokes until they submit, then gets the replay", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  const w = await newPlayer(browser);
  try {
    const bFrames = recordFrames(b.page);
    const wFrames = recordFrames(w.page);
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await joinRoom(w.page, code, "Wren");
    await byId(w.page, ids.watch).click();
    await expect(byId(w.page, ids.watch)).toBeChecked();
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await expect(byId(b.page, ids.drawing)).toBeVisible();

    // A draws and submits; B is still drawing and must see nothing of it.
    await drawStroke(a.page, 0);
    await submitDrawing(a.page);
    await drawStroke(b.page, 1);
    // Prove A's strokes were actually fanned out in this window (the watcher got them)…
    await expect.poll(() => wFrames.some((f) => strokeEvents.test(f.text))).toBe(true);
    await b.page.waitForTimeout(1_000); // several more frame intervals
    // …and that none reached B over WebSocket or HTTP polling.
    expect(bFrames.filter((f) => strokeEvents.test(f.text))).toHaveLength(0);
    await expect(byId(b.page, ids.live)).toHaveCount(0);

    // Once B submits, the server replays A's canvas to B.
    const submittedAt = Date.now();
    await submitDrawing(b.page);
    await expect.poll(() => bFrames.some((f) => f.at >= submittedAt && strokeEvents.test(f.text))).toBe(true);
  } finally {
    await closeAll(a.context, b.context, w.context);
  }
});

test("a watcher sees live strokes while players draw", async ({ browser }) => {
  const a = await newPlayer(browser);
  const b = await newPlayer(browser);
  const w = await newPlayer(browser);
  try {
    const wFrames = recordFrames(w.page); // before navigation: page.on("websocket") only sees new sockets
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await joinRoom(w.page, code, "Wren");
    await byId(w.page, ids.watch).click();
    await expect(byId(w.page, ids.watch)).toBeChecked();
    await expect(byId(a.page, ids.watching)).toHaveCount(1);
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    await drawStroke(a.page, 0);
    await expect.poll(() => wFrames.some((f) => strokeEvents.test(f.text))).toBe(true);
  } finally {
    await closeAll(a.context, b.context, w.context);
  }
});
