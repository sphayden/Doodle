import { expect, test } from "@playwright/test";
import { byId, createRoom, ids, joinRoom } from "./fixtures/game";

// Two tabs of ONE browser profile must be two independent players (sessionStorage tokens, D24).
test("two pages in the same browser context are two separate seats", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const one = await context.newPage();
    const two = await context.newPage();
    const code = await createRoom(one, "Tab one");
    await joinRoom(two, code, "Tab two");
    await expect(byId(one, ids.seat)).toHaveCount(2);
    await expect(byId(two, ids.seat)).toHaveCount(2);
    await expect(byId(one, ids.you)).toHaveCount(1);
    await expect(byId(one, ids.seat).filter({ has: byId(one, ids.you) })).toContainText("Tab one");
    await expect(byId(two, ids.seat).filter({ has: byId(two, ids.you) })).toContainText("Tab two");
    // Reloading either tab keeps its own seat.
    await two.reload();
    await expect(byId(two, ids.lobbyScreen)).toBeVisible();
    await expect(byId(two, ids.seat).filter({ has: byId(two, ids.you) })).toContainText("Tab two");
    await expect(byId(one, ids.seat)).toHaveCount(2);
  } finally {
    await context.close();
  }
});
