import type { Member, RoomState } from "./state";

export function canSeeLive(state: RoomState, member: Member): boolean {
  const round = state.round;
  return (
    state.phase === "drawing" &&
    !!round &&
    (member.role === "watcher" || !round.canvases.has(member.id) || round.submitted.has(member.id))
  );
}

export function canSeeCanvas(state: RoomState, member: Member, canvasId: string): boolean {
  const round = state.round;
  return (
    !!round?.canvases.has(canvasId) &&
    canSeeLive(state, member) &&
    canvasId !== member.id &&
    !round.hidden.has(canvasId) &&
    !round.kicked.has(canvasId)
  );
}
