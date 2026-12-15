import { z } from "zod";
import {
  AI_FALLBACKS,
  ROOM_CODE_ALPHABET,
  BRUSH_SIZES,
  DRAW_TIME_CHOICES,
  LIMITS,
  PALETTE_IDS,
  ROOM_CODE_LENGTH,
  ROUND_CHOICES,
  WORD_CATEGORY_IDS,
} from "./constants";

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
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`), "Invalid room code");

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

export const AiFallbackSchema = z.enum(AI_FALLBACKS);
export const SettingsSchema = z.strictObject({
  rounds: RoundsSchema,
  drawTimeSec: DrawTimeSchema,
  judgeMode: JudgeModeSchema,
  aiFallback: AiFallbackSchema,
  relaxedTimers: z.boolean(),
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
  .min(-0.05)
  .max(1.05)
  .transform((n) => Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000);

export const PointSchema = z.union([
  z.tuple([UnitSchema, UnitSchema]),
  z.tuple([UnitSchema, UnitSchema, UnitSchema]),
]);
export type Point = z.infer<typeof PointSchema>;

export const ToolSchema = z.enum(["pen", "eraser"]);
export const BrushSizeSchema = z
  .number()
  .int()
  .min(0)
  .max(BRUSH_SIZES.length - 1);

export const StrokeIdSchema = z
  .string()
  .min(1)
  .max(LIMITS.strokeIdMax)
  .regex(/^[A-Za-z0-9_-]+$/);

export const StrokeSchema = z.strictObject({
  id: StrokeIdSchema,
  tool: ToolSchema,
  color: PaletteColorSchema,
  size: BrushSizeSchema,
  points: z.array(PointSchema).max(LIMITS.pointsPerStrokeMax),
});
export type Stroke = z.infer<typeof StrokeSchema>;
