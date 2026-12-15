import { PROTOCOL_VERSION } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";

export const roomSnapshot = {
  v: PROTOCOL_VERSION,
  roomCode: "ABCD",
  revision: 1,
  phase: "lobby",
  gameId: null,
  roundId: null,
  startsAt: null,
  deadlineAt: null,
  view: { phase: "lobby" },
  you: { memberId: "me", role: "player", isHost: true, inRound: false, submitted: false, canSeeLive: false },
  phaseGen: 1,
  roundNumber: 0,
  totalRounds: 3,
  startPreview: null,
  judgeHealth: "ok",
  hostId: "me",
  settings: {
    rounds: 3,
    drawTimeSec: 60,
    judgeMode: "players",
    aiFallback: "players_vote",
    relaxedTimers: false,
    categories: [],
    customWords: [],
    locked: false,
  },
  roster: [],
  serverNow: Date.now(),
} satisfies RoomSnapshot;
