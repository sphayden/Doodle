import { describe, expect, it } from "vitest";
import {
  CANVAS,
  DEFAULT_CATEGORIES,
  MutationSchema,
  LIMITS,
  ROOM_CAP,
  TIMERS,
  commandSchemas,
  playerVoteDurationMs,
  SettingsPatchSchema,
  SettingsSchema,
  WORD_CATEGORY_IDS,
} from "../src/index";

describe("constants", () => {
  it("uses a single 4:3 canvas and a 16-person cap", () => {
    expect(CANVAS.width / CANVAS.height).toBeCloseTo(4 / 3);
    expect(ROOM_CAP).toBe(16);
  });
});

describe("player vote timer rule", () => {
  it("is 20 s for up to 4 drawings", () => {
    for (const n of [0, 1, 2, 3, 4]) expect(playerVoteDurationMs(n)).toBe(20_000);
  });
  it("adds 3 s per drawing past 4", () => {
    expect(playerVoteDurationMs(5)).toBe(23_000);
    expect(playerVoteDurationMs(10)).toBe(38_000);
    expect(playerVoteDurationMs(15)).toBe(53_000);
    expect(playerVoteDurationMs(16)).toBe(56_000);
    expect(playerVoteDurationMs(15) * 1.5).toBe(79_500);
    expect(playerVoteDurationMs(16) * 1.5).toBe(84_000);
  });
  it("caps at 60 s", () => {
    expect(playerVoteDurationMs(18)).toBe(60_000);
    expect(playerVoteDurationMs(100)).toBe(60_000);
  });
  it("respects custom timer configs", () => {
    expect(
      playerVoteDurationMs(6, { ...TIMERS, voteBaseMs: 100, votePerExtraDrawingMs: 10, voteCapMs: 115 }),
    ).toBe(115);
  });
});

describe("command schemas", () => {
  it("normalizes nicknames and rejects empty or control characters", () => {
    const create = commandSchemas["room:create"];
    expect(create.parse({ v: 1, nickname: "  Kit   Smith " }).nickname).toBe("Kit Smith");
    expect(create.safeParse({ v: 1, nickname: "   " }).success).toBe(false);
    expect(create.safeParse({ v: 1, nickname: "a\u0000b" }).success).toBe(false);
    expect(create.safeParse({ v: 1, nickname: "x".repeat(LIMITS.nicknameMax + 1) }).success).toBe(false);
  });

  it("uppercases room codes", () => {
    expect(commandSchemas["room:join"].parse({ v: 1, roomCode: " abcd ", nickname: "Kit" }).roomCode).toBe(
      "ABCD",
    );
    expect(commandSchemas["room:join"].safeParse({ v: 1, roomCode: "AB", nickname: "Kit" }).success).toBe(
      false,
    );
  });

  it("clamps slight overshoot and rejects NaN / bad tuples in stroke batches", () => {
    const sb = MutationSchema;
    const base = { kind: "points", strokeId: "s1", tool: "pen", colorId: "ink", sizeId: 1, done: false };
    const ok = sb.parse({
      ...base,
      points: [
        [-0.01, 1.02],
        [0.5, 0.5, 0.7],
      ],
    });
    expect(ok.kind === "points" && ok.points).toEqual([
      [0, 1],
      [0.5, 0.5, 0.7],
    ]);
    expect(sb.safeParse({ ...base, points: [[NaN, 0]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, points: [[0]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, points: [[5, 5]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, colorId: "#fff", points: [] }).success).toBe(false);
    expect(sb.safeParse({ ...base, sizeId: 7, points: [] }).success).toBe(false);
    const tooMany = Array.from({ length: LIMITS.pointsPerBatchMax + 1 }, () => [0.1, 0.1]);
    expect(sb.safeParse({ ...base, points: tooMany }).success).toBe(false);
  });

  it("validates settings patches", () => {
    expect(SettingsPatchSchema.parse({ rounds: 5 })).toEqual({ rounds: 5 });
    expect(SettingsPatchSchema.safeParse({ rounds: 4 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ drawTimeSec: 75 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ categories: ["dragons"] }).success).toBe(false);
    expect(SettingsPatchSchema.parse({ customWords: ["  Hot   Dog "] }).customWords).toEqual(["hot dog"]);
  });

  it("offers six word categories without actions and keeps the four defaults", () => {
    expect(WORD_CATEGORY_IDS).toEqual(["animals", "objects", "food", "nature", "places", "fantasy"]);
    expect(DEFAULT_CATEGORIES).toEqual(["animals", "objects", "food", "nature"]);
    const settings = {
      rounds: 3,
      drawTimeSec: 60,
      judgeMode: "ai",
      aiFallback: "players_vote",
      relaxedTimers: false,
      categories: [...DEFAULT_CATEGORIES],
      customWords: [],
      locked: false,
    };
    expect(SettingsSchema.safeParse(settings).success).toBe(true);
    for (const categories of [["actions"], ["animals", "actions"]]) {
      expect(SettingsPatchSchema.safeParse({ categories }).success).toBe(false);
      expect(SettingsSchema.safeParse({ ...settings, categories }).success).toBe(false);
    }
    expect(SettingsSchema.safeParse({ ...settings, categories: ["dragons"] }).success).toBe(false);
  });
});

describe("frozen Stage 1 contract", () => {
  it.each(Object.keys(commandSchemas) as (keyof typeof commandSchemas)[])(
    "rejects unexpected keys and wrong top-level types for %s",
    (name) => {
      const schema = commandSchemas[name];
      for (const value of [null, [], 1, undefined, { unknown: 1 }, JSON.parse('{"__proto__":true}')]) {
        expect(schema.safeParse(value).success).toBe(false);
      }
    },
  );

  it("uses the restricted room alphabet, four options, exact times and exact fallback choices", () => {
    expect(commandSchemas["room:peek"].safeParse({ roomCode: "ABO1" }).success).toBe(false);
    expect(commandSchemas["room:peek"].safeParse({ roomCode: "A23Z" }).success).toBe(true);
    for (const optionIndex of [0, 1, 2, 3]) {
      expect(commandSchemas["vote:word"].safeParse({ roundId: "r", optionIndex }).success).toBe(true);
    }
    expect(commandSchemas["vote:word"].safeParse({ roundId: "r", optionIndex: 4 }).success).toBe(false);
    for (const drawTimeSec of [45, 60, 90])
      expect(SettingsPatchSchema.safeParse({ drawTimeSec }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ drawTimeSec: 120 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ aiFallback: "players_vote", relaxedTimers: true }).success).toBe(
      true,
    );
    expect(SettingsPatchSchema.safeParse({ aiFallback: "none" }).success).toBe(false);
  });

  it("rejects infinite and out-of-range coordinates and unknown nested mutation fields", () => {
    const mut = { kind: "points", strokeId: "stroke", tool: "pen", colorId: "ink", sizeId: 0, done: true };
    for (const points of [[[0.5, Infinity]], [[-0.051, 0.5]], [[0.5, 1.051]]]) {
      expect(MutationSchema.safeParse({ ...mut, points }).success).toBe(false);
    }
    expect(MutationSchema.safeParse({ ...mut, points: [], pretend: 1 }).success).toBe(false);
  });
});

it("only accepts URL-safe stroke IDs within the 32-character limit", () => {
  const accepts = (strokeId: string) =>
    commandSchemas["canvas:mut"].safeParse({
      roundId: "round",
      seq: 1,
      mut: {
        kind: "points",
        strokeId,
        tool: "pen",
        colorId: "ink",
        sizeId: 0,
        points: [[0.5, 0.5]],
        done: true,
      },
    }).success;
  expect(accepts("aB0_-")).toBe(true);
  for (const id of ['a"b', "a\\b", "a\u0000b", "aéb", "12345678-1234-1234-1234-123456789abc"])
    expect(accepts(id)).toBe(false);
});
