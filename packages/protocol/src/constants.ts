/** Bumped whenever a breaking change is made to commands, events or payload shapes. */
export const PROTOCOL_VERSION = 3;

/**
 * The single logical canvas. 4:3. Strokes are stored normalized (0..1 on both axes), so this
 * only matters for rendering (aspect ratio and brush sizes in logical pixels).
 */
export const CANVAS = { width: 1200, height: 900 } as const;

/** 16 people in total per room (players + watchers, connected or holding a seat). */
export const ROOM_CAP = 16;
export const MIN_PLAYERS = 2;

export const ROOM_CODE_LENGTH = 4;
/** Room code alphabet: no 0/O, 1/I/L. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const ROUND_CHOICES = [1, 3, 5] as const;
export const DRAW_TIME_CHOICES = [45, 60, 90] as const;
export const DEFAULT_ROUNDS = 3;
export const DEFAULT_DRAW_TIME_SEC = 60;

export const WORD_OPTION_COUNT = 4;

/** Default timer values in milliseconds. The server can override these via env (tests). */
export const TIMERS = {
  wordVoteMs: 15_000,
  /** Pens down this long after the last active player submits (never past the deadline). */
  submitGraceMs: 3_000,
  /** When everyone connected has submitted but a disconnected drawer has not, wait this long. */
  awayDrawerWaitMs: 10_000,
  /** Player vote: base + per drawing past `voteFreeDrawings`, capped. */
  voteBaseMs: 20_000,
  votePerExtraDrawingMs: 3_000,
  voteFreeDrawings: 4,
  voteCapMs: 60_000,
  /** AI judge time budget before the round is declared unscored. */
  judgeTotalMs: 20_000,
  judgeAttemptMs: 10_000,
  voteCloseBeatMs: 2_000,
  revealMs: 1_500,
  silentReconnectMs: 5_000,
  waitForPlayersMs: 60_000,
  emptyRoomMs: 120_000,
  mockJudgeDelayMs: 1_500,
  resultsMs: 10_000,
  /** Host disconnect -> host handover. */
  hostHandoverMs: 30_000,
  /** Disconnected player's seat is held this long. */
  seatHoldMs: 120_000,
} as const;

export type TimerConfig = { -readonly [K in keyof typeof TIMERS]: number } & { drawingMsOverride?: number };

export const LIMITS = {
  nicknameMin: 1,
  nicknameMax: 20,
  customWordsMax: 100,
  wordMin: 1,
  wordMax: 32,
  pointsPerBatchMax: 256,
  pointsPerStrokeMax: 2_000,
  strokesPerDrawingMax: 1_000,
  pointsPerDrawingMax: 12_000,
  ingestedPointsMax: 30_000,
  baselineChunkBytes: 64 * 1024,
  sendBudgetBytes: 512 * 1024,
  deferredBudgetBytes: 1024 * 1024,
  strokeIdMax: 32,
  categoriesMax: 16,
  /** Socket.IO maxHttpBufferSize. */
  maxPayloadBytes: 64 * 1024,
} as const;

/** Token buckets for socket traffic and per-IP room operations. */
export const RATE_LIMITS = {
  general: { capacity: 20, refillPerSec: 10 },
  strokes: { capacity: 80, refillPerSec: 40 },
  /** Room creation per IP address. */
  createPerIp: { capacity: 5, refillPerSec: 1 / 12 },
  /** Room previews per IP, with burst capacity for parties sharing an address. */
  peekPerIp: { capacity: 60, refillPerSec: 1 },
  // 31^4 = 923,521 codes. At the default MAX_ROOMS of 500, a uniform guess
  // hits with probability 500 / 923,521 (~0.054%), or ~1,847 guesses per hit.
  // At 120 guesses/hour after the burst, that is ~15.4 hours per hit at the miss rate.
  missPerIp: { capacity: 10, refillPerSec: 1 / 30 },
} as const;

export type RateLimitConfig = {
  general: { capacity: number; refillPerSec: number };
  strokes: { capacity: number; refillPerSec: number };
  createPerIp: { capacity: number; refillPerSec: number };
  peekPerIp: { capacity: number; refillPerSec: number };
  missPerIp: { capacity: number; refillPerSec: number };
};

/**
 * Fixed drawing palette. These are drawing data (content), not UI theme. `eraser` is a tool,
 * not a colour; the client paints it in the canvas surface colour.
 */
export const PALETTE = [
  { id: "ink", name: "Ink", hex: "#23201A" },
  { id: "graphite", name: "Graphite", hex: "#55524C" },
  { id: "vermilion", name: "Vermilion", hex: "#B5432A" },
  { id: "ochre", name: "Ochre", hex: "#C8963E" },
  { id: "moss", name: "Moss", hex: "#5B7A5A" },
  { id: "slate", name: "Slate", hex: "#3E5C76" },
] as const;
export type PaletteColorId = (typeof PALETTE)[number]["id"];
export const PALETTE_IDS = PALETTE.map((c) => c.id) as unknown as readonly [
  PaletteColorId,
  ...PaletteColorId[],
];

/** Brush diameters in logical canvas pixels (see CANVAS), indexed by stroke `size`. */
export const BRUSH_SIZES = [4, 10, 24] as const;

export const WORD_CATEGORIES = [
  { id: "animals", name: "Animals" },
  { id: "objects", name: "Objects" },
  { id: "food", name: "Food" },
  { id: "nature", name: "Nature" },
  { id: "places", name: "Places" },
  { id: "actions", name: "Actions" },
  { id: "fantasy", name: "Fantasy" },
] as const;
export type WordCategoryId = (typeof WORD_CATEGORIES)[number]["id"];
export const WORD_CATEGORY_IDS = WORD_CATEGORIES.map((c) => c.id) as unknown as readonly [
  WordCategoryId,
  ...WordCategoryId[],
];
export const DEFAULT_CATEGORIES: WordCategoryId[] = ["animals", "objects", "food", "nature"];

/** Player-vote duration for a given number of drawings: 20 s + 3 s per drawing past 4, cap 60 s. */
export function playerVoteDurationMs(
  drawingCount: number,
  t: Pick<TimerConfig, "voteBaseMs" | "votePerExtraDrawingMs" | "voteFreeDrawings" | "voteCapMs"> = TIMERS,
): number {
  const extra = Math.max(0, drawingCount - t.voteFreeDrawings);
  return Math.min(t.voteCapMs, t.voteBaseMs + extra * t.votePerExtraDrawingMs);
}

/** Points per pick in player-vote and AI modes. */
export const POINTS = { first: 2, second: 1 } as const;

export const MIN_PLAYER_VOTERS = 3;
export const RELAXED_SCALE = 1.5;
export const AI_FALLBACKS = ["players_vote", "unscored"] as const;
export const FRAME_INTERVAL_MS = 100;
