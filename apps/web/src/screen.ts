import type { RoomSnapshot } from "@doodle/protocol";

export function screenFor(snapshot: RoomSnapshot, time: number) {
  if (snapshot.view.phase !== "drawing") return snapshot.view.phase;
  if (snapshot.startsAt !== null && time < snapshot.startsAt) return "reveal";
  if (!snapshot.you.inRound) return "watcher";
  if (snapshot.you.submitted) return "submitted";
  if (time >= Math.min(snapshot.deadlineAt ?? Infinity, snapshot.view.endCheck?.endsAt ?? Infinity))
    return "timesUp";
  return "drawing";
}
