import { DEFAULT_CATEGORIES, DEFAULT_DRAW_TIME_SEC, DEFAULT_ROUNDS } from "@doodle/protocol";
import type {
  Ballot,
  JudgeHealth,
  LastGame,
  Phase,
  Role,
  RoundResult,
  Settings,
  TimerConfig,
  WordResult,
} from "@doodle/protocol";
import type { CanvasLog } from "./canvas";

export interface Member {
  id: string;
  nickname: string;
  role: Role;
  nextRole?: Role;
  connected: boolean;
  connGen: number;
  bindingProof: string;
  resumeToken: string;
  connectedSince: number;
  joinedAt: number;
  awaySince?: number;
  awayUntil?: number;
  awayAnnounced: boolean;
}

export interface Entry {
  entryId: string;
  memberId: string;
  nickname: string;
}

export interface Judging {
  mode: "players" | "ai";
  entries: Set<string>;
  voters: Set<string>;
  ballots: Map<string, Ballot>;
  reopened: Set<string>;
  runnerUp: boolean;
  closeAt?: number;
  ai?: { attempt: number; attemptEndsAt: number; totalEndsAt: number };
  fallbackApplied?: Settings["aiFallback"];
}

export interface Round {
  id: string;
  number: number;
  timerScale: number;
  entries: Entry[];
  canvases: Map<string, CanvasLog>;
  options: string[];
  wordVotes: Map<string, number>;
  wordCloseAt?: number;
  wordResult?: WordResult;
  startsAt: number;
  cutoffAt?: number;
  endCheck?: { kind: "grace" | "awayWait"; since: number; endsAt: number };
  submitted: Map<string, number>;
  hidden: Set<string>;
  kicked: Set<string>;
  blurred: Set<string>;
  judging?: Judging;
  result?: RoundResult;
}

export interface RoomState {
  code: string;
  phase: Phase;
  phaseGen: number;
  revision: number;
  previewRevision: number;
  judgeHealth: JudgeHealth;
  deadlineAt?: number;
  waitingAt?: number;
  hostId?: string;
  lastHostId?: string;
  hostHandoverAt?: number;
  emptySince?: number;
  closed: boolean;
  settings: Settings;
  members: Map<string, Member>;
  blocked: Set<string>;
  gameId?: string;
  lastGame?: LastGame;
  gameRounds?: Settings["rounds"];
  judgingPlan?: { mode: "players" | "ai" | "unscored"; aiFallback: Settings["aiFallback"] };
  usedWords: Set<string>;
  round?: Round;
  archives: Round[];
  endedEarly: boolean;
}

export interface Rules {
  timers: TimerConfig;
  id(): string;
  rng(): number;
}

export function newRoom(code: string, now: number, judgeHealth: JudgeHealth): RoomState {
  return {
    code,
    phase: "lobby",
    phaseGen: 0,
    revision: 0,
    previewRevision: 0,
    judgeHealth,
    emptySince: now,
    closed: false,
    members: new Map(),
    blocked: new Set(),
    usedWords: new Set(),
    archives: [],
    endedEarly: false,
    settings: {
      rounds: DEFAULT_ROUNDS,
      drawTimeSec: DEFAULT_DRAW_TIME_SEC,
      judgeMode: "players",
      aiFallback: "players_vote",
      relaxedTimers: false,
      categories: [...DEFAULT_CATEGORIES],
      customWords: [],
      locked: false,
    },
  };
}
