import type { Mutation } from "@doodle/protocol";

export function point(strokeId = "dot"): Extract<Mutation, { kind: "points" }> {
  return {
    kind: "points",
    strokeId,
    tool: "pen",
    colorId: "ink",
    sizeId: 1,
    points: [[0.5, 0.5]],
    done: true,
  };
}
