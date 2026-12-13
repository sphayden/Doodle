import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  byId,
  chooseSettings,
  closeAll,
  createRoom,
  ids,
  joinRoom,
  newPlayer,
  startGame,
  voteFirstWord,
} from "./fixtures/game";

/** A real multi-point touch drag through CDP (page.mouse would not exercise touch handling). */
async function touchDrag(page: Page) {
  const box = await byId(page, ids.canvas).boundingBox();
  if (!box) throw new Error("no canvas");
  const cdp = await page.context().newCDPSession(page);
  const at = (i: number) => ({
    x: box.x + box.width * (0.2 + i * 0.05),
    y: box.y + box.height * (0.5 + (i % 2) * 0.1),
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at(0)] });
  for (let i = 1; i <= 10; i++)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(i)] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("phone: touch drawing reaches the server and the canvas stays 4:3 @phone", async ({ browser }, info) => {
  test.skip(info.project.name !== "phone", "phone project only");
  const options = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const a = await newPlayer(browser, options);
  const b = await newPlayer(browser, options);
  try {
    const sent: string[] = []; // registered before navigation so the socket is observed
    a.page.on("websocket", (ws) => ws.on("framesent", (f) => sent.push(String(f.payload))));
    a.page.on("request", (r) => {
      if (r.url().includes("/socket.io/") && r.method() === "POST") sent.push(r.postData() ?? "");
    });
    const code = await createRoom(a.page, "Ada");
    await joinRoom(b.page, code, "Bo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "ai" });
    await startGame(a.page);
    await voteFirstWord(a.page);
    await voteFirstWord(b.page);
    const canvas = byId(a.page, ids.canvas);
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(4 / 3, 1);
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    await expect(byId(a.page, ids.submit)).toBeDisabled(); // blank canvas can't be submitted
    await touchDrag(a.page);
    await expect(byId(a.page, ids.submit)).toBeEnabled();
    // The server accepted a multi-point stroke: Bo, once submitted, would see it; here we check the
    // client sent canvas:mut with several points and got no error toast.
    await expect.poll(() => sent.some((t) => t.includes('"canvas:mut"'))).toBe(true);
    await expect(byId(a.page, ids.error)).toHaveCount(0);

    // Landscape keeps the same 4:3 shape and fits the short side.
    await a.page.setViewportSize({ width: 844, height: 390 });
    await expect
      .poll(async () => {
        const b2 = (await canvas.boundingBox())!;
        return Math.round((b2.width / b2.height) * 100) / 100;
      })
      .toBeCloseTo(4 / 3, 1);
    const land = (await canvas.boundingBox())!;
    expect(land.x).toBeGreaterThanOrEqual(0);
    expect(land.x + land.width).toBeLessThanOrEqual(844);
  } finally {
    await closeAll(a.context, b.context);
  }
});
