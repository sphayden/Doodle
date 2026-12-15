import type { RoomState, Rules } from "./state";

export function nextWake(state: RoomState, { timers }: Rules): number {
  if (state.closed) return Infinity;
  const round = state.round;
  const due = [state.deadlineAt, state.waitingAt, state.hostHandoverAt];
  if (state.emptySince !== undefined) due.push(state.emptySince + timers.emptyRoomMs);
  for (const member of state.members.values()) {
    due.push(member.awayUntil);
    if (member.awaySince !== undefined && !member.awayAnnounced)
      due.push(member.awaySince + timers.silentReconnectMs);
  }
  if (state.phase === "wordVote") due.push(round?.wordCloseAt);
  if (state.phase === "drawing") due.push(round?.endCheck?.endsAt);
  if (state.phase === "judging") due.push(round?.judging?.closeAt, round?.judging?.ai?.attemptEndsAt);
  return Math.min(...due.map((at) => at ?? Infinity));
}
