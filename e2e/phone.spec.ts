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

// Phone layout flow: the 4:3 canvas fits the screen in portrait and landscape, and touch drawing enables Submit.
// (The phone project also runs the full two-tab game with touch drawing.)
test("phone: the canvas fits portrait and landscape and takes a touch stroke @phone", async ({
  browser,
}, info) => {
  test.skip(info.project.name !== "phone", "phone project only");
  const options = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const a = await newPlayer(browser, options);
  const b = await newPlayer(browser, options);
  try {
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    const canvas = byId(a.page, ids.canvas);
    await expect(canvas).toBeVisible();
    const portrait = (await canvas.boundingBox())!;
    expect(portrait.width / portrait.height).toBeCloseTo(4 / 3, 1);
    expect(portrait.x + portrait.width).toBeLessThanOrEqual(390);
    await expect(byId(a.page, ids.submit)).toBeDisabled();
    await drawStroke(a.page);
    await expect(byId(a.page, ids.submit)).toBeEnabled();

    await a.page.setViewportSize({ width: 844, height: 390 });
    await expect
      .poll(async () => {
        const box = (await canvas.boundingBox())!;
        return Math.round((box.width / box.height) * 100) / 100;
      })
      .toBeCloseTo(4 / 3, 1);
    const landscape = (await canvas.boundingBox())!;
    expect(landscape.x + landscape.width).toBeLessThanOrEqual(844);
    expect(landscape.x).toBeGreaterThanOrEqual(0);
    expect(landscape.y).toBeGreaterThanOrEqual(0);
    expect(landscape.y + landscape.height).toBeLessThanOrEqual(390);
    expect(
      await a.page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollHeight === root.clientHeight && root.scrollWidth === root.clientWidth;
      }),
    ).toBe(true);
  } finally {
    await closeAll(a.context, b.context);
  }
});
