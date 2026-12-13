import { expect, test } from "@playwright/test";
import { byId, closeAll, createRoom, ids, newPlayer } from "./fixtures/game";

test("the settings sheet offers the approved options and the share menu shows a QR", async ({ browser }) => {
  const a = await newPlayer(browser);
  try {
    await createRoom(a.page, "Ada");
    await byId(a.page, ids.settings).click();
    await expect(byId(a.page, ids.settingsSheet)).toBeVisible();
    for (const s of [45, 60, 90]) await expect(byId(a.page, `${ids.drawTime}-${s}`)).toBeVisible();
    await expect(byId(a.page, `${ids.drawTime}-60`)).toHaveAttribute("aria-pressed", "true");
    for (const r of [1, 3, 5]) await expect(byId(a.page, `${ids.rounds}-${r}`)).toBeVisible();
    await expect(byId(a.page, `${ids.rounds}-3`)).toHaveAttribute("aria-pressed", "true");
    await expect(byId(a.page, `${ids.fallback}-players_vote`)).toBeVisible();
    await expect(byId(a.page, `${ids.fallback}-unscored`)).toBeVisible();
    await expect(byId(a.page, ids.relaxed)).toBeVisible();
    await expect(byId(a.page, ids.lock)).toBeVisible();
    await expect(byId(a.page, ids.customWords)).toBeVisible();
    await byId(a.page, ids.settingsClose).click();
    await byId(a.page, ids.share).first().click();
    await expect(byId(a.page, ids.qr)).toBeVisible();
  } finally {
    await closeAll(a.context);
  }
});
