import { LIMITS, RATE_LIMITS } from "@doodle/protocol";
import { describe, expect, it } from "vitest";
import { readConfig } from "../../src/config";
import { materialize, mutate, newCanvas } from "../../src/core/canvas";
import { FakeScheduler } from "../../src/core/scheduler";
import { standings, tally } from "../../src/core/scoring";
import { ipKey } from "../../src/net/ipKey";
import { KeyedRateLimiter, TokenBucket } from "../../src/net/rateLimit";
import { point } from "../helpers/points";

describe("room utilities", () => {
  it("fires nested timers and respects cancellation", () => {
    const clock = new FakeScheduler(0);
    const values: number[] = [];
    clock.clearTimeout(clock.setTimeout(() => values.push(-1), 5));
    clock.setTimeout(() => {
      values.push(clock.now());
      clock.setTimeout(() => values.push(clock.now()), 3);
    }, 2);
    clock.advance(10);
    expect(values).toEqual([2, 5]);
    expect(clock.pending).toBe(0);
  });

  it("keeps a single ordered mutation cursor across duplicate appends, undo and clear", () => {
    const log = newCanvas();
    expect(mutate(log, 2, point())).toEqual({ ok: false, code: "OUT_OF_SEQUENCE", expected: 1 });
    expect(mutate(log, 1, point())).toEqual({ ok: true });
    expect(mutate(log, 1, point())).toEqual({ ok: true, dup: true });
    expect(materialize(log)).toHaveLength(1);
    mutate(log, 2, { kind: "undo" });
    mutate(log, 3, point("another"));
    mutate(log, 4, { kind: "clear" });
    mutate(log, 5, { kind: "undo" });
    expect(log).toMatchObject({ strokes: [], lastSeq: 5, retained: 0, ingested: 2 });
  });

  it("does not refund the ingest budget when a canvas is cleared", () => {
    const log = newCanvas();
    const mutation = {
      ...point(),
      kind: "points",
      points: Array.from({ length: 250 }, () => [0.5, 0.5] as [number, number]),
    } as const;
    for (let n = 0; n < LIMITS.ingestedPointsMax / 250; n++) {
      expect(mutate(log, n * 2 + 1, mutation).ok).toBe(true);
      expect(mutate(log, n * 2 + 2, { kind: "clear" }).ok).toBe(true);
    }
    expect(mutate(log, log.lastSeq + 1, mutation)).toEqual({ ok: false, code: "LIMIT_EXCEEDED" });
  });

  it("uses points, first picks and submission time for competition ranks", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({
      entryId: String(n),
      memberId: String(n),
      nickname: String(n),
      submittedAt: n === 5 ? 100 : 10,
      blank: false,
      kicked: false,
      hidden: false,
    }));
    const results = tally(rows, [
      { first: "2", second: "1" },
      { first: "3", second: "1" },
    ]);
    expect(results.map(({ entryId, points, rank }) => [entryId, points, rank])).toEqual([
      ["2", 2, 1],
      ["3", 2, 1],
      ["1", 2, 3],
      ["4", 0, 4],
      ["5", 0, 5],
    ]);
    expect(standings([results], [])[4]).toMatchObject({ memberId: "5", rank: 4 });
  });

  it("shares first place three ways when one voter abstains and drawings share the cutoff", () => {
    const rows = ["A", "B", "C", "D"].map((name) => ({
      entryId: name,
      memberId: name,
      nickname: name,
      submittedAt: 100,
      blank: false,
      kicked: false,
      hidden: false,
    }));
    const results = tally(rows, [
      { first: "B", second: "C" },
      { first: "C", second: "A" },
      { first: "A", second: "B" },
    ]);
    expect(
      results.map(({ points, firstPicks, secondPicks, rank }) => [points, firstPicks, secondPicks, rank]),
    ).toEqual([
      [3, 1, 1, 1],
      [3, 1, 1, 1],
      [3, 1, 1, 1],
      [0, 0, 0, 4],
    ]);
  });

  it("charges fractional weighted tokens and never evicts debt under key pressure", () => {
    const clock = new FakeScheduler(0);
    const single = new TokenBucket(3, 1, () => clock.now());
    const keyed = new KeyedRateLimiter(1, 1, () => clock.now(), 1);
    expect(single.take(2.5)).toBe(true);
    expect(single.take(1)).toBe(false);
    expect(keyed.take("old")).toBe(true);
    clock.advance(500);
    expect(single.take(1)).toBe(true);
    expect(keyed.take("new")).toBe(false);
    expect(keyed.take("old")).toBe(false);
    clock.advance(500);
    expect(keyed.take("new")).toBe(true);
  });

  it("validates server configuration and guards production test overrides", () => {
    expect(readConfig({ PORT: "0", DOODLE_DRAWING_MS: "21", TRUST_PROXY: "1" })).toMatchObject({
      port: 0,
      trustProxy: 1,
      timers: { drawingMsOverride: 21 },
    });
    expect(() => readConfig({ NODE_ENV: "production", MOCK_JUDGE_FAIL: "always" })).toThrow(
      /DOODLE_ALLOW_TEST_TIMERS/,
    );
    expect(() => readConfig({ MOCK_JUDGE_FAIL: "typo" })).toThrow();
    expect(readConfig({}).rateLimits.createPerIp.capacity).toBe(RATE_LIMITS.createPerIp.capacity);
    expect(
      readConfig({ NODE_ENV: "test", DOODLE_CREATE_PER_IP_CAPACITY: "500" }).rateLimits.createPerIp.capacity,
    ).toBe(500);
    for (const nodeEnv of [undefined, "", "prod", "Production", "development"]) {
      expect(() => readConfig({ NODE_ENV: nodeEnv, DOODLE_CREATE_PER_IP_CAPACITY: "500" })).toThrow(
        /refused/,
      );
    }
    expect(() => readConfig({ NODE_ENV: "production", DOODLE_CREATE_PER_IP_CAPACITY: "500" })).toThrow(
      /refused in production/,
    );
    expect(() =>
      readConfig({
        NODE_ENV: "production",
        DOODLE_ALLOW_TEST_TIMERS: "1",
        DOODLE_CREATE_PER_IP_CAPACITY: "500",
      }),
    ).toThrow(/refused in production/);
    expect(() => readConfig({ NODE_ENV: "test", DOODLE_CREATE_PER_IP_CAPACITY: "0" })).toThrow();
    expect(() => readConfig({ NODE_ENV: "test", DOODLE_CREATE_PER_IP_CAPACITY: "10001" })).toThrow();
    expect(() => readConfig({ PORT: "-1" })).toThrow();
  });
});

it("accumulates standings across rounds and shares place after the cumulative first-pick tiebreak", () => {
  const rows = ["A", "B", "C", "D"].map((name, i) => ({
    entryId: name,
    memberId: name,
    nickname: name,
    submittedAt: i,
    blank: false,
    kicked: false,
    hidden: false,
  }));
  const rounds = [
    tally(rows, [{ first: "A", second: "D" }]),
    tally(rows, [{ first: "B", second: "D" }]),
    tally(rows, [{ first: "C", second: "A" }]),
  ];
  expect(
    standings(rounds.slice(0, 2), []).map(({ memberId, total, firstPicks, rank }) => [
      memberId,
      total,
      firstPicks,
      rank,
    ]),
  ).toEqual([
    ["A", 2, 1, 1],
    ["B", 2, 1, 1],
    ["D", 2, 0, 3],
    ["C", 0, 0, 4],
  ]);
  expect(
    standings(rounds, []).map(({ memberId, total, firstPicks, rank }) => [memberId, total, firstPicks, rank]),
  ).toEqual([
    ["A", 3, 1, 1],
    ["B", 2, 1, 2],
    ["C", 2, 1, 2],
    ["D", 2, 0, 4],
  ]);
});

it("uses one bucket for an IPv6 /64 and one key for IPv4 and mapped IPv6", () => {
  const limiter = new KeyedRateLimiter(1, 1, () => 0);
  expect(limiter.take(ipKey("2001:DB8:0042::1"))).toBe(true);
  expect(limiter.take(ipKey("2001:db8:42:0:abcd::99"))).toBe(false);
  expect(limiter.take(ipKey("2001:db8:42:1::1"))).toBe(true);
  expect(limiter.take(ipKey("192.0.2.5"))).toBe(true);
  expect(limiter.take(ipKey("::ffff:192.0.2.5"))).toBe(false);
  expect(limiter.take(ipKey("0:0:0:0:0:FFFF:C000:205"))).toBe(false);
  expect(ipKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
});
