import type { Point, Stroke } from "../src/index";

export function stroke(points: Point[], size = 0, tool: Stroke["tool"] = "pen"): Stroke {
  return { id: "stroke", points, size, tool, color: "ink" };
}

export const fixtures: [string, Stroke[], boolean][] = [
  ["empty", [], false],
  ["dot", [stroke([[0.5, 0.5]])], true],
  [
    "thin line crossing cell boundaries",
    [
      stroke([
        [0.49, 0.5, 0],
        [0.51, 0.5, 0],
      ]),
    ],
    true,
  ],
  ["outside", [stroke([[-0.02, 0.02]])], false],
  ["edge clipped", [stroke([[0, 0, 1]])], true],
  ["eraser only", [stroke([[0.5, 0.5]], 2, "eraser")], false],
  [
    "partial erase",
    [
      stroke([
        [0.49, 0.5],
        [0.51, 0.5],
      ]),
      stroke([[0.49, 0.5]], 0, "eraser"),
    ],
    true,
  ],
  ["full erase", [stroke([[0.5, 0.5]]), stroke([[0.5, 0.5]], 2, "eraser")], false],
  [
    "clipped erasure residue (browser sample 57)",
    [
      {
        id: "stroke",
        points: [
          [0.5055977972224355, 0.40948964725248516, 1],
          [0.5117373086686712, 0.4077305423939833, 0.81490015424788],
          [0.5107892650383292, 0.41540674737771044, 0.6229432190302759],
          [0.5093193515087477, 0.4075889209139859, 0.2153807389549911],
          [0.5101050100900466, 0.40593895725905893, 0.7551633527036756],
        ],
        size: 1,
        tool: "pen",
        color: "ink",
      },
      {
        id: "stroke",
        points: [[0.5055977972224355, 0.40948964725248516]],
        size: 2,
        tool: "eraser",
        color: "ink",
      },
    ],
    true,
  ],
  [
    "near-invisible erasure residue (browser sample 230)",
    [
      {
        id: "stroke",
        points: [
          [0.18756012804806232, 0.7582071737851948, 0],
          [0.18171028772485442, 0.7556940358161228, 0.25783041026443243],
          [0.18630654526350554, 0.7537735590653029, 0.7327377249021083],
          [0.18753026123158634, 0.7595953287527664, 0.22785974340513349],
          [0.18725337058131117, 0.755685679486487, 0.5122634589206427],
        ],
        size: 0,
        tool: "pen",
        color: "ink",
      },
      {
        id: "stroke",
        points: [
          [0.18756012804806232, 0.7582071737851948, 0],
          [0.18171028772485442, 0.7556940358161228, 0.25783041026443243],
          [0.18630654526350554, 0.7537735590653029, 0.7327377249021083],
          [0.18753026123158634, 0.7595953287527664, 0.22785974340513349],
          [0.18725337058131117, 0.755685679486487, 0.5122634589206427],
        ],
        size: 1,
        tool: "eraser",
        color: "ink",
      },
    ],
    true,
  ],
];

export function generateDrawings(count: number): Stroke[][] {
  let state = 41267;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const corpus: Stroke[][] = [];
  for (let i = 0; i < count; i++) {
    const x = i % 13 === 0 ? -0.001 : random();
    const y = i % 17 === 0 ? Math.floor(random() * 90) / 90 : random();
    const pressure = i % 2;
    const points: Point[] = [[x, y, pressure]];
    if (i % 4) {
      for (let n = 0; n < 4; n++)
        points.push([x + (random() - 0.5) / 80, y + (random() - 0.5) / 80, random()]);
    }
    const drawing = [stroke(points, i % 3), stroke(i % 7 ? points : [[x, y]], (i + 1) % 3, "eraser")];
    if (i % 5 === 0) drawing.pop(); // Undo.
    if (i % 29 === 0) drawing.length = 0; // Clear.
    if (i % 31 === 0) drawing.push(stroke([[x + 0.012, y, 1]]));
    corpus.push(drawing);
  }
  return corpus;
}
