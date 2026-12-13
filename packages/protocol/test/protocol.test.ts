import { describe, expect, it } from "vitest";
import {
  CANVAS,
  LIMITS,
  ROOM_CAP,
  TIMERS,
  commandSchemas,
  playerVoteDurationMs,
  SettingsPatchSchema,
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
  });
  it("caps at 60 s", () => {
    expect(playerVoteDurationMs(18)).toBe(60_000);
    expect(playerVoteDurationMs(100)).toBe(60_000);
  });
  it("respects custom timer configs", () => {
    expect(playerVoteDurationMs(6, { ...TIMERS, voteBaseMs: 100, votePerExtraDrawingMs: 10, voteCapMs: 115 })).toBe(115);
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
    expect(commandSchemas["room:join"].parse({ v: 1, roomCode: " abcd ", nickname: "Kit" }).roomCode).toBe("ABCD");
    expect(commandSchemas["room:join"].safeParse({ v: 1, roomCode: "AB", nickname: "Kit" }).success).toBe(false);
  });

  it("clamps slight overshoot and rejects NaN / bad tuples in stroke batches", () => {
    const sb = commandSchemas["stroke:batch"];
    const base = { roundId: "r1", strokeId: "s1", tool: "pen", color: "ink", size: 1, done: false };
    const ok = sb.parse({ ...base, points: [[-0.01, 1.2], [0.5, 0.5, 0.7]] });
    expect(ok.points).toEqual([[0, 1], [0.5, 0.5, 0.7]]);
    expect(sb.safeParse({ ...base, points: [[NaN, 0]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, points: [[0]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, points: [[5, 5]] }).success).toBe(false);
    expect(sb.safeParse({ ...base, color: "#fff", points: [] }).success).toBe(false);
    expect(sb.safeParse({ ...base, size: 7, points: [] }).success).toBe(false);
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
});
