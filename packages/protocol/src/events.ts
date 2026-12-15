import { z } from "zod";
import { LIMITS, ROOM_CAP, WORD_OPTION_COUNT } from "./constants";
import {
  AiFallbackSchema,
  BrushSizeSchema,
  IdSchema,
  JudgeModeSchema,
  NicknameSchema,
  PaletteColorSchema,
  PhaseSchema,
  PointSchema,
  ProtocolVersionSchema,
  ResumeTokenSchema,
  RoleSchema,
  RoomCodeSchema,
  SettingsPatchSchema,
  SettingsSchema,
  StrokeIdSchema,
  StrokeSchema,
  ToolSchema,
} from "./schemas";

const object = z.strictObject;
const integer = z.int().nonnegative();
const time = z.number();
const round = { roundId: IdSchema };
const target = object({ memberId: IdSchema });
const session = { v: ProtocolVersionSchema };
const previewRequest = { revision: integer, confirmUnscored: z.boolean().optional() };
const canvasIds = z.array(IdSchema).max(ROOM_CAP - 1);
export const MutationSchema = z.discriminatedUnion("kind", [
  object({
    kind: z.literal("points"),
    strokeId: StrokeIdSchema,
    tool: ToolSchema,
    colorId: PaletteColorSchema,
    sizeId: BrushSizeSchema,
    points: z.array(PointSchema).max(LIMITS.pointsPerBatchMax),
    done: z.boolean(),
  }),
  object({ kind: z.literal("undo") }),
  object({ kind: z.literal("clear") }),
]);
export type Mutation = z.infer<typeof MutationSchema>;

export const commandSchemas = {
  "room:peek": object({ roomCode: RoomCodeSchema }),
  "room:create": object({ ...session, nickname: NicknameSchema }),
  "room:join": object({
    ...session,
    roomCode: RoomCodeSchema,
    nickname: NicknameSchema,
    role: RoleSchema.optional(),
  }),
  "session:resume": object({
    ...session,
    roomCode: RoomCodeSchema,
    resumeToken: ResumeTokenSchema,
    bindingProof: ResumeTokenSchema.optional(),
    takeover: z.boolean(),
  }),
  "room:leave": object({}),
  "room:role": object({ role: RoleSchema }),
  "room:settings": SettingsPatchSchema,
  "room:kick": target,
  "room:host": target,
  "room:move": target,
  "room:hide": object({ ...round, target: IdSchema }),
  "game:start": object(previewRequest),
  "game:rematch": object({ gameId: IdSchema, ...previewRequest }),
  "game:lobby": object({ gameId: IdSchema }),
  "game:end": object({ gameId: IdSchema }),
  "vote:word": object({ ...round, optionIndex: integer.max(WORD_OPTION_COUNT - 1) }),
  "canvas:mut": object({ ...round, seq: integer.min(1), mut: MutationSchema }),
  "drawing:submit": object({ ...round, throughSeq: integer }),
  "canvas:sync": object({ ...round, canvasIds: canvasIds.optional() }),
  "canvas:view": object({ ...round, canvasIds }),
  "judge:vote": object({ ...round, first: IdSchema, second: IdSchema.optional() }),
  "gallery:get": object({ gameId: IdSchema, roundNumber: integer.min(1).max(5) }),
};
export type CommandName = keyof typeof commandSchemas;
export type CommandPayload<K extends CommandName> = z.input<(typeof commandSchemas)[K]>;
export type ParsedCommand<K extends CommandName> = z.output<(typeof commandSchemas)[K]>;
export const COMMAND_NAMES = Object.keys(commandSchemas) as CommandName[];

export const ErrorCodeSchema = z.enum([
  "INVALID_PAYLOAD",
  "VERSION_MISMATCH",
  "NOT_IN_ROOM",
  "ALREADY_IN_ROOM",
  "WRONG_PHASE",
  "STALE_ROUND",
  "RATE_LIMITED",
  "ROOM_FULL",
  "ROOM_LOCKED",
  "ROOM_NOT_FOUND",
  "NOT_HOST",
  "INVALID_TARGET",
  "INVALID_TOKEN",
  "SEAT_IN_USE",
  "NICKNAME_BLOCKED",
  "NOT_ENOUGH_PLAYERS",
  "WORD_POOL_TOO_SMALL",
  "CONFIRM_REQUIRED",
  "INVALID_VOTE",
  "ALREADY_SUBMITTED",
  "EMPTY_DRAWING",
  "LIMIT_EXCEEDED",
  "OUT_OF_SEQUENCE",
  "INTERNAL",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export const JudgeHealthSchema = z.enum(["ok", "down"]);
export type JudgeHealth = z.infer<typeof JudgeHealthSchema>;
export const EffectiveModeSchema = z.enum(["players", "ai", "unscored"]);
export const StartPreviewSchema = object({
  revision: integer,
  mode: EffectiveModeSchema,
  connectedPlayers: integer,
  wordCount: integer,
  aiFallback: AiFallbackSchema,
  switched: z.boolean(),
});
export type StartPreview = z.infer<typeof StartPreviewSchema>;
export const AckErrorSchema = object({
  ok: z.literal(false),
  code: ErrorCodeSchema,
  expected: integer.optional(),
  startPreview: StartPreviewSchema.optional(),
});
export type AckError = z.infer<typeof AckErrorSchema>;
export const WordResultSchema = object({
  options: z.array(z.string()).length(WORD_OPTION_COUNT),
  tallies: z.array(integer).length(WORD_OPTION_COUNT),
  tied: z.array(z.string()),
  chosen: z.string(),
  random: z.boolean(),
});
export type WordResult = z.infer<typeof WordResultSchema>;
export const ResultEntrySchema = object({
  entryId: IdSchema,
  memberId: IdSchema,
  nickname: z.string(),
  points: integer,
  firstPicks: integer,
  secondPicks: integer,
  rank: integer,
  blank: z.boolean(),
  kicked: z.boolean(),
  hidden: z.boolean(),
  submittedAt: time,
});
export type ResultEntry = z.infer<typeof ResultEntrySchema>;
export const StandingSchema = object({
  memberId: IdSchema,
  nickname: z.string(),
  total: integer,
  firstPicks: integer,
  rank: integer,
});
export type Standing = z.infer<typeof StandingSchema>;
export const UnscoredReasonSchema = z.enum([
  "casual",
  "no_drawings",
  "insufficient_drawings",
  "no_ballots",
  "judge_unavailable",
]);
export type UnscoredReason = z.infer<typeof UnscoredReasonSchema>;
export const RoundResultSchema = object({
  ...round,
  roundNumber: integer,
  word: z.string(),
  mode: EffectiveModeSchema,
  entries: z.array(ResultEntrySchema),
  unscoredReason: UnscoredReasonSchema.optional(),
  judgeUnavailable: z.boolean().optional(),
  fallbackApplied: AiFallbackSchema.optional(),
  feedback: z.string().optional(),
  ballotsCast: integer,
});
export type RoundResult = z.infer<typeof RoundResultSchema>;
export const BallotSchema = object({ first: IdSchema, second: IdSchema.optional() });
export type Ballot = z.infer<typeof BallotSchema>;
const ballotView = BallotSchema.partial().extend({
  status: z.enum(["none", "cast", "reopened", "ineligible"]),
});
const rosterMember = object({
  memberId: IdSchema,
  nickname: z.string(),
  role: RoleSchema,
  nextRole: RoleSchema.optional(),
  connected: z.boolean(),
  awaySince: time.optional(),
  joinedAt: time,
  inRound: z.boolean(),
  submitted: z.boolean(),
});
const turnout = { votedDots: z.array(z.boolean()), eligibleCount: integer };
const lastGame = object({
  standings: z.array(StandingSchema),
  endedEarly: z.boolean(),
  noWinner: z.boolean(),
  roundsPlayed: integer,
});
export type LastGame = z.infer<typeof lastGame>;
const view = z.discriminatedUnion("phase", [
  object({ phase: z.literal("lobby"), lastGame: lastGame.optional() }),
  object({
    phase: z.literal("wordVote"),
    options: z.array(z.string()).length(WORD_OPTION_COUNT),
    ...turnout,
  }),
  object({
    phase: z.literal("drawing"),
    word: z.string(),
    wordResult: WordResultSchema,
    submittedCount: integer,
    participantCount: integer,
    hidden: z.array(IdSchema),
    endCheck: object({
      kind: z.enum(["grace", "awayWait"]),
      endsAt: time,
      waitingFor: z.array(IdSchema),
    }).optional(),
  }),
  object({
    phase: z.literal("judging"),
    word: z.string(),
    effectiveMode: JudgeModeSchema,
    aiStatus: z.enum(["judging", "retrying", "fallback"]).optional(),
    fallbackApplied: AiFallbackSchema.optional(),
    entryIds: z.array(IdSchema),
    ownEntryId: IdSchema.optional(),
    runnerUp: z.boolean(),
    ...turnout,
    yourBallot: ballotView,
  }),
  RoundResultSchema.extend({
    phase: z.literal("results"),
    standings: z.array(StandingSchema),
    waiting: object({ deadlineAt: time }).optional(),
  }),
  object({
    phase: z.literal("gameOver"),
    standings: z.array(StandingSchema),
    endedEarly: z.boolean(),
    noWinner: z.boolean(),
    bestOfEach: z.array(
      object({ memberId: IdSchema, gameId: IdSchema, roundNumber: integer, entryId: IdSchema }),
    ),
    roundsSummary: z.array(RoundResultSchema),
  }),
]);
export const RoomSnapshotSchema = object({
  v: ProtocolVersionSchema,
  roomCode: RoomCodeSchema,
  gameId: IdSchema.nullable(),
  revision: integer,
  phase: PhaseSchema,
  phaseGen: integer,
  roundId: IdSchema.nullable(),
  roundNumber: integer,
  totalRounds: integer,
  serverNow: time,
  startsAt: time.nullable(),
  deadlineAt: time.nullable(),
  settings: SettingsSchema,
  judgeHealth: JudgeHealthSchema,
  startPreview: StartPreviewSchema.nullable(),
  hostId: IdSchema.nullable(),
  roster: z.array(rosterMember),
  you: object({
    memberId: IdSchema,
    role: RoleSchema,
    inRound: z.boolean(),
    isHost: z.boolean(),
    submitted: z.boolean(),
    canSeeLive: z.boolean(),
    optionIndex: integer.optional(),
  }),
  view,
});
export type RoomSnapshot = z.infer<typeof RoomSnapshotSchema>;
const frameItem = object({ canvasId: IdSchema, seq: integer, mut: MutationSchema });
export type FrameItem = z.infer<typeof frameItem>;
const chunk = {
  replayId: integer,
  chunkIndex: integer,
  chunkCount: integer.min(1),
  strokes: z.array(StrokeSchema),
};
export const NoticeSchema = object({
  kind: z.enum(["joined", "left", "away", "back", "kicked", "host_changed", "role_changed"]),
  memberId: IdSchema,
  nickname: z.string(),
});
export type Notice = z.infer<typeof NoticeSchema>;
const terminal = object({ roomCode: RoomCodeSchema });
export const serverEventSchemas = {
  "room:snapshot": RoomSnapshotSchema,
  "canvas:frame": object({ ...round, items: z.array(frameItem) }),
  "canvas:hidden": z.union([
    object({ ...round, canvasId: IdSchema, phase: z.literal("prescore") }),
    object({ ...round, entryId: IdSchema, phase: z.enum(["prescore", "postscore"]) }),
  ]),
  "canvas:baseline": object({ ...round, canvasId: IdSchema, throughSeq: integer, ...chunk }),
  "gallery:entry": object({
    ...round,
    gameId: IdSchema,
    roundNumber: integer,
    entryId: IdSchema,
    blurred: z.boolean(),
    ...chunk,
  }),
  "room:notice": NoticeSchema,
  "room:kicked": terminal,
  "session:replaced": terminal,
  "room:closed": terminal,
  "server:error": AckErrorSchema.omit({ ok: true }),
};
export type ServerEventName = keyof typeof serverEventSchemas;
export type ServerEventPayload<K extends ServerEventName> = z.infer<(typeof serverEventSchemas)[K]>;
export const SessionAckSchema = object({
  ok: z.literal(true),
  roomCode: RoomCodeSchema,
  memberId: IdSchema,
  nickname: z.string(),
  resumeToken: ResumeTokenSchema,
  bindingProof: ResumeTokenSchema,
  snapshot: RoomSnapshotSchema,
  ownCanvas: object({ throughSeq: integer, strokes: z.array(StrokeSchema) }).nullable(),
});
export type SessionAck = z.infer<typeof SessionAckSchema>;
export const PeekAckSchema = object({
  ok: z.literal(true),
  exists: z.boolean(),
  phase: PhaseSchema.nullable(),
  memberCount: integer,
  full: z.boolean(),
  locked: z.boolean(),
  hostNickname: z.string().nullable(),
});
export type PeekAck = z.infer<typeof PeekAckSchema>;
const success = object({ ok: z.literal(true) });
export const commandAckSchemas = {
  "room:peek": PeekAckSchema,
  "room:create": SessionAckSchema,
  "room:join": SessionAckSchema,
  "session:resume": SessionAckSchema,
  "drawing:submit": success.extend({ submittedAt: time }),
  "canvas:mut": success.extend({ dup: z.literal(true).optional() }),
} as const;
type CommandAckData = typeof commandAckSchemas;
export type AckFor<K extends CommandName> =
  (K extends keyof CommandAckData ? z.infer<CommandAckData[K]> : z.infer<typeof success>) | AckError;
export type ClientToServerEvents = {
  [K in CommandName]: (payload: CommandPayload<K>, ack?: (res: AckFor<K>) => void) => void;
};
export type ServerToClientEvents = {
  [K in ServerEventName]: (payload: ServerEventPayload<K>) => void;
};
