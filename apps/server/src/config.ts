import { resolve } from "node:path";
import { FRAME_INTERVAL_MS, RATE_LIMITS, TIMERS } from "@doodle/protocol";
import type { RateLimitConfig, TimerConfig } from "@doodle/protocol";
import { z } from "zod";

const integer = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const flag = z.enum(["0", "1"]).default("0");
const envSchema = z.object({
  NODE_ENV: z.string().optional(),
  PORT: integer(0, 65535).default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
  CORS_ORIGIN: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  WEB_DIST: z.string().min(1).optional(),
  TRUST_PROXY: integer(0, 32).default(0),
  MAX_ROOMS: integer(1, 50_000).default(500),
  DOODLE_FAST_TIMERS: flag,
  DOODLE_ALLOW_TEST_TIMERS: flag,
  DOODLE_FRAME_INTERVAL_MS: integer(1, 60_000).optional(),
  MOCK_JUDGE_DELAY_MS: integer(0, 60_000).optional(),
  MOCK_JUDGE_SEED: z.string().max(128).default("doodle"),
  /** Test override: room:create / room:peek bucket size per IP (e2e opens many rooms from 127.0.0.1). */
  DOODLE_CREATE_PER_IP_CAPACITY: integer(1, 10_000).optional(),
  MOCK_JUDGE_FAIL: z
    .string()
    .regex(/^(?:never|always|first-attempt|invalid|hang|rounds:[1-5](?:,[1-5])*)$/)
    .default("never"),
  MOCK_JUDGE_HEALTH: z.enum(["ok", "down"]).default("ok"),
});

const timerVars = Object.keys(TIMERS).map(
  (key) =>
    [
      key as keyof TimerConfig,
      "DOODLE_" + key.replace(/[A-Z]/g, (letter) => "_" + letter).toUpperCase(),
    ] as const,
);

export function readConfig(raw: NodeJS.ProcessEnv = process.env) {
  const env = envSchema.parse(raw);
  if (env.NODE_ENV !== "test" && env.DOODLE_CREATE_PER_IP_CAPACITY !== undefined) {
    // Allow-list: only NODE_ENV=test may use it (never production, unset or misspelled), even with DOODLE_ALLOW_TEST_TIMERS=1: it weakens abuse limits.
    throw new Error(
      "DOODLE_CREATE_PER_IP_CAPACITY is a test-only override and is refused unless NODE_ENV=test (refused in production)",
    );
  }
  const tuned = [
    ...timerVars.map(([, key]) => key),
    "DOODLE_DRAWING_MS",
    "DOODLE_FRAME_INTERVAL_MS",
    "MOCK_JUDGE_DELAY_MS",
    "MOCK_JUDGE_SEED",
    "DOODLE_CREATE_PER_IP_CAPACITY",
  ].some((key) => raw[key] !== undefined);
  const fast = env.DOODLE_FAST_TIMERS === "1";
  if (
    env.NODE_ENV === "production" &&
    env.DOODLE_ALLOW_TEST_TIMERS !== "1" &&
    (fast || tuned || env.MOCK_JUDGE_FAIL !== "never" || env.MOCK_JUDGE_HEALTH !== "ok")
  ) {
    throw new Error("Test timer and mock overrides require DOODLE_ALLOW_TEST_TIMERS=1 in production");
  }
  const timers: TimerConfig = { ...TIMERS };
  if (fast)
    Object.assign(timers, {
      wordVoteMs: 400,
      voteCloseBeatMs: 40,
      revealMs: 40,
      drawingMsOverride: 2000,
      submitGraceMs: 75,
      awayDrawerWaitMs: 400,
      silentReconnectMs: 150,
      voteBaseMs: 800,
      votePerExtraDrawingMs: 100,
      voteCapMs: 2000,
      judgeAttemptMs: 400,
      judgeTotalMs: 800,
      resultsMs: 500,
      waitForPlayersMs: 2000,
      mockJudgeDelayMs: 0,
    } satisfies Partial<TimerConfig>);
  for (const [key, variable] of timerVars) {
    if (raw[variable] !== undefined)
      timers[key] = integer(key === "mockJudgeDelayMs" ? 0 : 1, 600_000).parse(raw[variable]);
  }
  if (raw.DOODLE_DRAWING_MS !== undefined)
    timers.drawingMsOverride = integer(1, 600_000).parse(raw.DOODLE_DRAWING_MS);
  const origins = new Set(
    (env.CORS_ORIGIN ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
      .map((origin) => {
        const url = new URL(origin);
        if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin)
          throw new Error("CORS_ORIGIN entries must be HTTP origins");
        return origin;
      }),
  );
  return {
    port: env.PORT,
    host: env.HOST,
    origins,
    logLevel: env.LOG_LEVEL,
    webDist: env.WEB_DIST ?? resolve(import.meta.dirname, "../../../apps/web/dist"),
    trustProxy: env.TRUST_PROXY,
    maxRooms: env.MAX_ROOMS,
    timers,
    frameInterval: env.DOODLE_FRAME_INTERVAL_MS ?? FRAME_INTERVAL_MS,
    rateLimits: {
      ...RATE_LIMITS,
      createPerIp: {
        ...RATE_LIMITS.createPerIp,
        capacity: env.DOODLE_CREATE_PER_IP_CAPACITY ?? RATE_LIMITS.createPerIp.capacity,
      },
    } satisfies RateLimitConfig,
    mock: {
      delay: env.MOCK_JUDGE_DELAY_MS ?? timers.mockJudgeDelayMs,
      seed: env.MOCK_JUDGE_SEED,
      fail: env.MOCK_JUDGE_FAIL,
      health: env.MOCK_JUDGE_HEALTH,
    },
  };
}
export type Config = ReturnType<typeof readConfig>;
