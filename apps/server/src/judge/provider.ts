import { IdSchema } from "@doodle/protocol";
import { z } from "zod";
import type { JudgeHealth, Stroke } from "@doodle/protocol";

export interface JudgeInput {
  roundId: string;
  roundNumber: number;
  attempt: number;
  word: string;
  entries: { entryId: string; strokes: Stroke[] }[];
}

export const JudgeOutputSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("ok"),
    first: IdSchema,
    second: IdSchema.optional(),
    feedback: z.string().max(512).optional(),
  }),
  z.strictObject({ status: z.literal("unavailable"), reason: z.string().max(128) }),
]);
export type JudgeOutput = z.infer<typeof JudgeOutputSchema>;

export interface JudgeProvider {
  health(): JudgeHealth;
  judge(input: JudgeInput, signal: AbortSignal): Promise<JudgeOutput>;
}
