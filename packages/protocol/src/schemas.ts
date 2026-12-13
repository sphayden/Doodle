import { z } from "zod";
import { BRUSH_SIZES, DRAW_TIME_CHOICES, LIMITS, PALETTE_IDS, ROOM_CODE_LENGTH, ROUND_CHOICES, WORD_CATEGORY_IDS } from "./constants";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Printable text only: rejects control / format / unassigned code points. */
const PRINTABLE = /^[^\p{C}]*$/u;

export const ProtocolVersionSchema = z.number().int().nonnegative();

export const RoomCodeSchema = z
  .string()
  .max(16)
  .trim()
  .toUpperCase()
  .regex(new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`), "Invalid room code");

export const NicknameSchema = z
  .string()
  .max(LIMITS.nicknameMax * 4)
  .transform((s) => s.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(LIMITS.nicknameMin).max(LIMITS.nicknameMax).regex(PRINTABLE, "Invalid characters"));

export const WordSchema = z
  .string()
  .max(LIMITS.wordMax * 4)
  .transform((s) => s.replace(/\s+/g, " ").trim().toLowerCase())
  .pipe(z.string().min(LIMITS.wordMin).max(LIMITS.wordMax).regex(PRINTABLE, "Invalid characters"));

export const IdSchema = z.string().min(1).max(64);
export const PlayerIdSchema = IdSchema;
export const RoundIdSchema = IdSchema;
export const ResumeTokenSchema = z.string().min(16).max(128);

export const RoleSchema = z.enum(["player", "watcher"]);
export type Role = z.infer<typeof RoleSchema>;

export const JudgeModeSchema = z.enum(["players", "ai"]);
export type JudgeMode = z.infer<typeof JudgeModeSchema>;

export const PhaseSchema = z.enum(["lobby", "wordVote", "drawing", "judging", "results", "gameOver"]);
export type Phase = z.infer<typeof PhaseSchema>;

export const CategoryIdSchema = z.enum(WORD_CATEGORY_IDS);
export const PaletteColorSchema = z.enum(PALETTE_IDS);

export const RoundsSchema = z.literal(ROUND_CHOICES);
export const DrawTimeSchema = z.literal(DRAW_TIME_CHOICES);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const SettingsSchema = z.object({
  rounds: RoundsSchema,
  drawTimeSec: DrawTimeSchema,
  judgeMode: JudgeModeSchema,
  categories: z.array(CategoryIdSchema).max(LIMITS.categoriesMax),
  customWords: z.array(WordSchema).max(LIMITS.customWordsMax),
  locked: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = SettingsSchema.partial();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

// ---------------------------------------------------------------------------
// Strokes
// ---------------------------------------------------------------------------

/** A normalized coordinate. Slight overshoot is clamped; NaN/Infinity are rejected. */
const UnitSchema = z
  .number()
  .min(-1)
  .max(2)
  .transform((n) => Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000);

export const PointSchema = z.union([z.tuple([UnitSchema, UnitSchema]), z.tuple([UnitSchema, UnitSchema, UnitSchema])]);
export type Point = z.infer<typeof PointSchema>;

export const ToolSchema = z.enum(["pen", "eraser"]);
export const BrushSizeSchema = z
  .number()
  .int()
  .min(0)
  .max(BRUSH_SIZES.length - 1);

export const StrokeIdSchema = z.string().min(1).max(LIMITS.strokeIdMax);

export const StrokeSchema = z.object({
  id: StrokeIdSchema,
  tool: ToolSchema,
  color: PaletteColorSchema,
  size: BrushSizeSchema,
  points: z.array(PointSchema).max(LIMITS.pointsPerStrokeMax),
});
export type Stroke = z.infer<typeof StrokeSchema>;

/** One live batch of a stroke. The first batch for a strokeId starts the stroke. */
export const StrokeBatchSchema = z.object({
  strokeId: StrokeIdSchema,
  tool: ToolSchema,
  color: PaletteColorSchema,
  size: BrushSizeSchema,
  points: z.array(PointSchema).max(LIMITS.pointsPerBatchMax),
  done: z.boolean(),
});
export type StrokeBatch = z.infer<typeof StrokeBatchSchema>;

export const CanvasOpSchema = z.enum(["undo", "clear"]);
export type CanvasOp = z.infer<typeof CanvasOpSchema>;

// ---------------------------------------------------------------------------
// Client -> server commands (each acknowledged)
// ---------------------------------------------------------------------------

const Empty = z.object({});

export const commandSchemas = {
  "room:create": z.object({ v: ProtocolVersionSchema, nickname: NicknameSchema }),
  "room:join": z.object({
    v: ProtocolVersionSchema,
    roomCode: RoomCodeSchema,
    nickname: NicknameSchema,
    as: RoleSchema.optional(),
  }),
  "session:resume": z.object({ v: ProtocolVersionSchema, resumeToken: ResumeTokenSchema }),
  "room:leave": Empty,
  /** Switch between playing and watching (lobby, results, game over). */
  "room:role": z.object({ role: RoleSchema }),
  /** Host only, lobby or game over. */
  "room:settings": SettingsPatchSchema,
  /** Host only. Client confirms first. */
  "room:kick": z.object({ playerId: PlayerIdSchema }),
  /** Host only: make someone else host. */
  "room:host": z.object({ playerId: PlayerIdSchema }),
  /** Host only, lobby. */
  "game:start": Empty,
  "vote:word": z.object({ roundId: RoundIdSchema, word: z.string().min(1).max(LIMITS.wordMax * 4) }),
  "stroke:batch": StrokeBatchSchema.extend({ roundId: RoundIdSchema }),
  "canvas:op": z.object({ roundId: RoundIdSchema, op: CanvasOpSchema }),
  "drawing:submit": z.object({ roundId: RoundIdSchema }),
  "judge:vote": z.object({
    roundId: RoundIdSchema,
    first: PlayerIdSchema,
    second: PlayerIdSchema.optional(),
  }),
  /** Host only, game over: new game in the same room, straight to the word vote. */
  "game:rematch": Empty,
  /** Host only, game over: back to the lobby (scores reset). */
  "game:lobby": Empty,
} as const;

export type CommandName = keyof typeof commandSchemas;
export type CommandPayload<K extends CommandName> = z.input<(typeof commandSchemas)[K]>;
export type ParsedCommand<K extends CommandName> = z.output<(typeof commandSchemas)[K]>;
export const COMMAND_NAMES = Object.keys(commandSchemas) as CommandName[];

// ---------------------------------------------------------------------------
// Acks
// ---------------------------------------------------------------------------

export const ErrorCodeSchema = z.enum([
  "INVALID_PAYLOAD",
  "VERSION_MISMATCH",
  "NOT_IN_ROOM",
  "ALREADY_IN_ROOM",
  "WRONG_PHASE",
  "STALE_ROUND",
  "RATE_LIMITED",
  "ROOM_FULL",
  "ROOM_NOT_FOUND",
  "ROOM_LOCKED",
  "NOT_HOST",
  "FORBIDDEN",
  "INVALID_TOKEN",
  "NICKNAME_BLOCKED",
  "NOT_ENOUGH_PLAYERS",
  "ALREADY_SUBMITTED",
  "EMPTY_DRAWING",
  "LIMIT_EXCEEDED",
  "INVALID_VOTE",
  "NOT_FOUND",
  "INTERNAL",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const AckErrorSchema = z.object({ ok: z.literal(false), code: ErrorCodeSchema, message: z.string().optional() });
export type AckError = z.infer<typeof AckErrorSchema>;

// ---------------------------------------------------------------------------
// Server -> client: snapshot
// ---------------------------------------------------------------------------

export const MemberSchema = z.object({
  id: PlayerIdSchema,
  nickname: z.string(),
  role: RoleSchema,
  connected: z.boolean(),
  isHost: z.boolean(),
  /** Cumulative points in the current game. */
  score: z.number(),
  joinedAt: z.number(),
  /** Taking part in the current round (fixed when the round starts). */
  inRound: z.boolean(),
  /** Submitted their drawing in the current round. */
  submitted: z.boolean(),
});
export type Member = z.infer<typeof MemberSchema>;

export const WordVoteViewSchema = z.object({
  options: z.array(z.string()),
  /** Anonymous turnout only; tallies are revealed at close (see wordResult). */
  votedCount: z.number().int(),
  eligibleCount: z.number().int(),
});

export const WordResultSchema = z.object({
  options: z.array(z.string()),
  tallies: z.array(z.number().int()),
  /** Words that tied for most votes (length >= 2 means a tie-break was drawn). */
  tied: z.array(z.string()),
  chosen: z.string(),
  /** True when nobody voted or the tie was broken at random. */
  random: z.boolean(),
});
export type WordResult = z.infer<typeof WordResultSchema>;

export const DrawingViewSchema = z.object({
  participantCount: z.number().int(),
  submittedCount: z.number().int(),
  /** Set once pens-down is scheduled (everyone submitted). */
  graceEndsAt: z.number().nullable(),
});

export const JudgingViewSchema = z.object({
  mode: JudgeModeSchema,
  /** Player ids with a (non-blank) drawing on the ballot, in a shuffled, stable order. */
  entries: z.array(PlayerIdSchema),
  /** Players in the round who drew nothing. */
  blank: z.array(PlayerIdSchema),
  votedCount: z.number().int(),
  eligibleCount: z.number().int(),
});

export const ResultEntrySchema = z.object({
  playerId: PlayerIdSchema,
  nickname: z.string(),
  points: z.number().int(),
  firstPicks: z.number().int(),
  secondPicks: z.number().int(),
  /** 1-based place; equal ranks share the place. */
  rank: z.number().int(),
  blank: z.boolean(),
  submittedAt: z.number().nullable(),
});
export type ResultEntry = z.infer<typeof ResultEntrySchema>;

export const UnscoredReasonSchema = z.enum(["no_drawings", "no_ballots", "judge_unavailable"]);
export type UnscoredReason = z.infer<typeof UnscoredReasonSchema>;

export const RoundResultSchema = z.object({
  roundId: RoundIdSchema,
  roundNumber: z.number().int(),
  word: z.string(),
  mode: JudgeModeSchema,
  unscored: z.boolean(),
  unscoredReason: UnscoredReasonSchema.nullable(),
  entries: z.array(ResultEntrySchema),
  ballotsCast: z.number().int(),
  feedback: z.string().nullable(),
});
export type RoundResult = z.infer<typeof RoundResultSchema>;

export const StandingSchema = z.object({
  playerId: PlayerIdSchema,
  nickname: z.string(),
  total: z.number().int(),
  firstPicks: z.number().int(),
  rank: z.number().int(),
});
export type Standing = z.infer<typeof StandingSchema>;

export const YouSchema = z.object({
  playerId: PlayerIdSchema,
  role: RoleSchema,
  isHost: z.boolean(),
  inRound: z.boolean(),
  submitted: z.boolean(),
  wordVote: z.string().nullable(),
  judgeVote: z.object({ first: PlayerIdSchema, second: PlayerIdSchema.nullable() }).nullable(),
  /** May cast a ballot in the current judging phase. */
  canVote: z.boolean(),
  /** Receives other people's live strokes right now. */
  canSeeLive: z.boolean(),
});
export type You = z.infer<typeof YouSchema>;

export const RoomSnapshotSchema = z.object({
  v: z.number().int(),
  roomCode: z.string(),
  phase: PhaseSchema,
  roundId: RoundIdSchema.nullable(),
  /** 1-based; 0 before the first round. */
  roundNumber: z.number().int(),
  totalRounds: z.number().int(),
  /** Absolute server time (ms since epoch) when the current phase ends, if timed. */
  deadlineAt: z.number().nullable(),
  serverNow: z.number(),
  hostId: PlayerIdSchema.nullable(),
  /** Increments on every roster change (join, leave, kick, role, host). */
  rosterVersion: z.number().int(),
  settings: SettingsSchema,
  members: z.array(MemberSchema),
  wordVote: WordVoteViewSchema.nullable(),
  wordResult: WordResultSchema.nullable(),
  word: z.string().nullable(),
  drawing: DrawingViewSchema.nullable(),
  judging: JudgingViewSchema.nullable(),
  /** Latest round result (results and game over). */
  results: RoundResultSchema.nullable(),
  /** Every completed round of the current game. */
  rounds: z.array(RoundResultSchema),
  standings: z.array(StandingSchema),
  /** Game over reached because fewer than 2 players were left. */
  endedEarly: z.boolean(),
  you: YouSchema,
});
export type RoomSnapshot = z.infer<typeof RoomSnapshotSchema>;

// ---------------------------------------------------------------------------
// Server -> client: other events
// ---------------------------------------------------------------------------

export const StrokesEventSchema = z.object({
  roundId: RoundIdSchema,
  authorId: PlayerIdSchema,
  batch: StrokeBatchSchema,
});
export type StrokesEvent = z.infer<typeof StrokesEventSchema>;

export const CanvasOpEventSchema = z.object({ roundId: RoundIdSchema, authorId: PlayerIdSchema, op: CanvasOpSchema });
export type CanvasOpEvent = z.infer<typeof CanvasOpEventSchema>;

/** Full replacement of the listed authors' canvases for a round. */
export const StrokeHistoryEventSchema = z.object({
  roundId: RoundIdSchema,
  byAuthor: z.record(PlayerIdSchema, z.array(StrokeSchema)),
});
export type StrokeHistoryEvent = z.infer<typeof StrokeHistoryEventSchema>;

export const NoticeSchema = z.object({
  kind: z.enum(["joined", "left", "away", "back", "kicked", "host_changed", "role_changed"]),
  playerId: PlayerIdSchema,
  nickname: z.string(),
});
export type Notice = z.infer<typeof NoticeSchema>;

export const ServerErrorEventSchema = z.object({ code: ErrorCodeSchema, message: z.string().optional() });

export const serverEventSchemas = {
  "room:snapshot": RoomSnapshotSchema,
  strokes: StrokesEventSchema,
  "canvas:op": CanvasOpEventSchema,
  "stroke:history": StrokeHistoryEventSchema,
  "room:notice": NoticeSchema,
  /** You were removed by the host. Your resume token no longer works. */
  "room:kicked": z.object({ roomCode: z.string() }),
  /** Another tab/device resumed your seat; this socket is detached. */
  "session:replaced": z.object({ roomCode: z.string() }),
  /** Errors for commands sent without an ack callback. */
  "server:error": ServerErrorEventSchema,
} as const;

export type ServerEventName = keyof typeof serverEventSchemas;
export type ServerEventPayload<K extends ServerEventName> = z.infer<(typeof serverEventSchemas)[K]>;

// ---------------------------------------------------------------------------
// Acks per command
// ---------------------------------------------------------------------------

export type SessionAck = {
  ok: true;
  roomCode: string;
  playerId: string;
  resumeToken: string;
  snapshot: RoomSnapshot;
};

export interface CommandAckData {
  "room:create": SessionAck;
  "room:join": SessionAck;
  "session:resume": SessionAck;
  "drawing:submit": { ok: true; submittedAt: number };
}

export type AckFor<K extends CommandName> = (K extends keyof CommandAckData ? CommandAckData[K] : { ok: true }) | AckError;

// ---------------------------------------------------------------------------
// Typed Socket.IO maps
// ---------------------------------------------------------------------------

export type ClientToServerEvents = {
  [K in CommandName]: (payload: CommandPayload<K>, ack?: (res: AckFor<K>) => void) => void;
};

export type ServerToClientEvents = {
  [K in ServerEventName]: (payload: ServerEventPayload<K>) => void;
};
