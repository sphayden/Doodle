import { mkdirSync } from "node:fs";
import { join } from "node:path";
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
  submitDrawing,
  voteFirstWord,
} from "../fixtures/game";

/** Screenshot harness for the layout directions. Runs only with LAYOUT_SHOTS_DIR set. */
const dir = process.env.LAYOUT_SHOTS_DIR;
test.skip(!dir, "set LAYOUT_SHOTS_DIR to capture layout screenshots");

type Pt = [number, number];
type Path = { points: Pt[]; color?: number; size?: number };

const ring = (cx: number, cy: number, rx: number, ry: number, from = 0, to = 1): Pt[] =>
  Array.from({ length: 28 }, (_, i) => {
    const t = (from + ((to - from) * i) / 27) * Math.PI * 2;
    return [cx + Math.cos(t) * rx, cy + Math.sin(t) * ry];
  });

/** Four recognisable sketches in normalised canvas coordinates (0..1). */
const art: Path[][] = [
  // Mira: a house with a sun
  [
    {
      points: [
        [0.25, 0.8],
        [0.25, 0.48],
        [0.62, 0.48],
        [0.62, 0.8],
        [0.25, 0.8],
      ],
      color: 0,
      size: 1,
    },
    {
      points: [
        [0.21, 0.5],
        [0.435, 0.26],
        [0.66, 0.5],
      ],
      color: 2,
      size: 1,
    },
    {
      points: [
        [0.4, 0.8],
        [0.4, 0.64],
        [0.47, 0.64],
        [0.47, 0.8],
      ],
      color: 1,
      size: 0,
    },
    { points: ring(0.8, 0.22, 0.07, 0.09), color: 3, size: 2 },
    {
      points: [
        [0.08, 0.86],
        [0.92, 0.86],
      ],
      color: 4,
      size: 2,
    },
  ],
  // Jonah: a boat on waves
  [
    {
      points: [
        [0.2, 0.62],
        [0.8, 0.62],
        [0.7, 0.76],
        [0.3, 0.76],
        [0.2, 0.62],
      ],
      color: 0,
      size: 1,
    },
    {
      points: [
        [0.5, 0.62],
        [0.5, 0.18],
        [0.74, 0.56],
        [0.5, 0.56],
      ],
      color: 2,
      size: 1,
    },
    {
      points: Array.from({ length: 24 }, (_, i): Pt => [0.06 + i * 0.038, 0.84 + (i % 2 ? 0.03 : -0.03)]),
      color: 5,
      size: 2,
    },
  ],
  // Priya: a cat face
  [
    { points: ring(0.5, 0.52, 0.24, 0.28), color: 0, size: 1 },
    {
      points: [
        [0.3, 0.34],
        [0.32, 0.12],
        [0.44, 0.27],
      ],
      color: 0,
      size: 1,
    },
    {
      points: [
        [0.56, 0.27],
        [0.68, 0.12],
        [0.7, 0.34],
      ],
      color: 0,
      size: 1,
    },
    { points: ring(0.41, 0.48, 0.03, 0.04), color: 4, size: 2 },
    { points: ring(0.59, 0.48, 0.03, 0.04), color: 4, size: 2 },
    {
      points: [
        [0.44, 0.64],
        [0.5, 0.68],
        [0.56, 0.64],
      ],
      color: 2,
      size: 0,
    },
    {
      points: [
        [0.2, 0.58],
        [0.38, 0.6],
      ],
      color: 1,
      size: 0,
    },
    {
      points: [
        [0.62, 0.6],
        [0.8, 0.58],
      ],
      color: 1,
      size: 0,
    },
  ],
  // Theo: a tree on a hill
  [
    { points: ring(0.5, 1.05, 0.5, 0.25, 0.5, 1), color: 4, size: 2 },
    {
      points: [
        [0.47, 0.82],
        [0.47, 0.5],
        [0.53, 0.5],
        [0.53, 0.82],
      ],
      color: 1,
      size: 1,
    },
    { points: ring(0.5, 0.36, 0.17, 0.2), color: 4, size: 2 },
    {
      points: [
        [0.12, 0.2],
        [0.18, 0.16],
        [0.24, 0.2],
      ],
      color: 0,
      size: 0,
    },
  ],
];

async function pick(page: Page, id: string, index: number | undefined) {
  if (index === undefined) return;
  await byId(page, id)
    .nth(index)
    .click({ timeout: 2_000 })
    .catch(() => undefined);
}

async function drawPath(page: Page, path: Path) {
  await pick(page, ids.swatch, path.color);
  await pick(page, ids.size, path.size);
  const box = await byId(page, ids.canvas).last().boundingBox();
  if (!box) throw new Error("Canvas has no bounding box");
  const points = path.points.map(([x, y]) => ({
    x: box.x + box.width * Math.min(0.99, Math.max(0.01, x)),
    y: box.y + box.height * Math.min(0.99, Math.max(0.01, y)),
  }));
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points[0]!] });
    for (const point of points.slice(1))
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    return;
  }
  await page.mouse.move(points[0]!.x, points[0]!.y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 3 });
  await page.mouse.up();
}

test("layout shots", async ({ browser }, info) => {
  const out = join(dir!, info.project.name);
  mkdirSync(out, { recursive: true });
  const options = {
    viewport: info.project.use.viewport ?? { width: 1440, height: 900 },
    hasTouch: info.project.use.hasTouch,
    isMobile: info.project.use.isMobile,
  };
  const players = await Promise.all([0, 1, 2, 3].map(() => newPlayer(browser, options)));
  const [a, b, c, d] = players as [
    (typeof players)[0],
    (typeof players)[0],
    (typeof players)[0],
    (typeof players)[0],
  ];
  const shot = (page: Page, name: string) => page.screenshot({ path: join(out, `${name}.png`) });
  try {
    const code = await createRoom(a.page, "Mira");
    await joinRoom(b.page, code, "Jonah");
    await joinRoom(c.page, code, "Priya");
    await joinRoom(d.page, code, "Theo");
    await chooseSettings(a.page, { [ids.rounds]: 1, [ids.judgeMode]: "players" });
    await startGame(a.page);
    for (const p of players) await voteFirstWord(p.page);
    for (const p of players) await expect(byId(p.page, ids.canvas).last()).toBeVisible();
    for (const [i, p] of players.entries()) for (const path of art[i]!) await drawPath(p.page, path);
    await submitDrawing(b.page);
    await submitDrawing(c.page);
    await a.page.waitForTimeout(600);
    await shot(a.page, "drawing");
    if (info.project.name === "landscape") return;
    await submitDrawing(a.page);
    await submitDrawing(d.page);
    await expect(byId(a.page, ids.judging)).toBeVisible({ timeout: 30_000 });
    for (const p of players) {
      const picks = [ids.first, ids.second];
      const tiles = byId(p.page, ids.gallery);
      for (let i = 0; i < 4 && picks.length; i++) {
        await tiles.nth(i).click();
        const button = byId(p.page, picks[0]!);
        if (await button.isEnabled().catch(() => false)) {
          if (p === a && picks.length === 1) await shot(a.page, "voting-pick");
          await button.click();
          picks.shift();
        }
        await byId(p.page, ids.galleryClose)
          .click({ timeout: 2_000 })
          .catch(() => undefined);
      }
      if (p === a) {
        await a.page.waitForTimeout(300);
        await shot(a.page, "voting");
      }
      await byId(p.page, ids.ballot).click();
    }
    await expect(byId(a.page, ids.results)).toBeVisible({ timeout: 30_000 });
    await a.page.waitForTimeout(5_000);
    await shot(a.page, "results");
    const skip = byId(a.page, ids.skipReveal);
    if (await skip.isVisible().catch(() => false)) await skip.click();
    await expect(byId(a.page, ids.gameOver)).toBeVisible({ timeout: 40_000 });
    await a.page.waitForTimeout(1_500);
    await shot(a.page, "gameover");
  } finally {
    await closeAll(...players.map((p) => p.context));
  }
});
