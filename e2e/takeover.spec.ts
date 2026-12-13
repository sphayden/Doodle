import { expect, test } from "@playwright/test";
import { byId, createRoom, ids } from "./fixtures/game";

// D24: a duplicated tab (cloned sessionStorage) must not silently take the seat.
test("a duplicated tab is asked 'Play here?' and only takes the seat on request", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const original = await context.newPage();
    const code = await createRoom(original, "Ada");
    // window.open from the page clones its sessionStorage into the new tab, like "Duplicate tab".
    const [dupe] = await Promise.all([
      context.waitForEvent("page"),
      original.evaluate((url) => window.open(url, "_blank"), `/r/${code}`),
    ]);
    await expect(byId(dupe, ids.takeoverPrompt)).toBeVisible();
    await expect(byId(original, ids.lobbyScreen)).toBeVisible();
    await dupe.reload();
    await expect(byId(dupe, ids.takeoverPrompt)).toBeVisible();
    await expect(byId(original, ids.lobbyScreen)).toBeVisible();
    await byId(dupe, ids.takeover).click();
    await expect(byId(dupe, ids.lobbyScreen)).toBeVisible();
    await expect(byId(original, ids.otherTab)).toBeVisible();
  } finally {
    await context.close();
  }
});
