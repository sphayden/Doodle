import {
  LIMITS,
  MIN_PLAYERS,
  MIN_PLAYER_VOTERS,
  playerVoteDurationMs,
  RELAXED_SCALE,
  ROOM_CAP,
  WORD_OPTION_COUNT,
} from "@doodle/protocol";
import type {
  AckError,
  Ballot,
  CommandName,
  JudgeHealth,
  Notice,
  ParsedCommand,
  Phase,
  Role,
  StartPreview,
  UnscoredReason,
} from "@doodle/protocol";
import type { JudgeOutput } from "../judge/provider";
import { canvasVisible, materialize, mutate, newCanvas } from "./canvas";
import type { Effect } from "./effects";
import { shuffled } from "./rng";
import { roomStandings, tally } from "./scoring";
import type { Member, RoomState, Rules } from "./state";
import { canSeeCanvas, canSeeLive } from "./visibility";
import { nextWake } from "./wake";
import { wordPool } from "./words";

type RoomCommand = Exclude<CommandName, "room:peek" | "room:create" | "room:join" | "session:resume">;
export type Action = { [K in RoomCommand]: { name: K; data: ParsedCommand<K> } }[RoomCommand];
export type Reply = AckError | { ok: true; dup?: true; submittedAt?: number };

const common = { "room:leave": true, "room:host": true, "room:kick": true, "room:move": true } as const;
export const TABLE: Record<Phase, Partial<Record<RoomCommand, true>>> = {
  lobby: { ...common, "room:settings": true, "room:role": true, "game:start": true },
  wordVote: { ...common, "vote:word": true },
  drawing: {
    ...common,
    "canvas:mut": true,
    "drawing:submit": true,
    "canvas:sync": true,
    "canvas:view": true,
    "room:hide": true,
  },
  judging: { ...common, "gallery:get": true, "judge:vote": true, "room:hide": true },
  results: { ...common, "gallery:get": true, "room:role": true, "room:hide": true, "game:end": true },
  gameOver: {
    ...common,
    "gallery:get": true,
    "room:role": true,
    "room:hide": true,
    "room:settings": true,
    "game:rematch": true,
    "game:lobby": true,
  },
};
const hostOnly = new Set<RoomCommand>([
  "room:host",
  "room:kick",
  "room:move",
  "room:hide",
  "room:settings",
  "game:start",
  "game:rematch",
  "game:lobby",
  "game:end",
]);
const fail = (code: AckError["code"]): AckError => ({ ok: false, code });
const ok = { ok: true } as const;
const MAX_ROOM_NICKNAME_BLOCKS = 1024;

export function preview(state: RoomState): StartPreview {
  const connectedPlayers = [...state.members.values()].filter(
    (m) => m.connected && (m.nextRole ?? m.role) === "player",
  ).length;
  const playerVote = connectedPlayers >= MIN_PLAYER_VOTERS;
  const mode =
    state.settings.judgeMode === "players" && playerVote
      ? "players"
      : state.judgeHealth === "ok"
        ? "ai"
        : playerVote
          ? "players"
          : "unscored";
  return {
    revision: state.previewRevision,
    mode,
    connectedPlayers,
    wordCount: wordPool(state.settings).length,
    aiFallback: state.settings.aiFallback,
    switched: mode !== state.settings.judgeMode,
  };
}

export function connectedVoters(state: RoomState, ids: Iterable<string>): string[] {
  return [...ids].filter((id) => state.members.get(id)?.connected);
}

export class Machine {
  effects: Effect[] = [];
  snapshotDirty = true;
  private lastPreview: StartPreview;

  constructor(
    readonly state: RoomState,
    readonly rules: Rules,
  ) {
    this.lastPreview = preview(state);
  }

  private touch(checkPreview = false) {
    this.state.revision++;
    this.snapshotDirty = true;
    if (!checkPreview) return;
    const current = preview(this.state);
    const previous = this.lastPreview;
    this.lastPreview = current;
    if (
      current.mode !== previous.mode ||
      current.connectedPlayers !== previous.connectedPlayers ||
      current.wordCount !== previous.wordCount ||
      current.aiFallback !== previous.aiFallback ||
      current.switched !== previous.switched
    )
      this.state.previewRevision++;
  }

  setHealth(health: JudgeHealth) {
    if (health === this.state.judgeHealth) return;
    this.state.judgeHealth = health;
    this.touch(true);
  }

  private phase(phase: Phase, deadlineAt?: number) {
    if (phase === "gameOver") {
      for (const member of this.state.members.values()) {
        member.role = member.nextRole ?? member.role;
        member.nextRole = undefined;
      }
    }
    this.state.phase = phase;
    this.state.phaseGen++;
    this.state.deadlineAt = deadlineAt;
    this.state.waitingAt = undefined;
    this.touch(phase === "gameOver" || phase === "lobby");
  }

  private notice(kind: Notice["kind"], member: Member) {
    this.effects.push({ kind: "notice", notice: { kind, memberId: member.id, nickname: member.nickname } });
  }

  private host(member?: Member) {
    const s = this.state;
    s.hostHandoverAt = undefined;
    const previousHost = s.hostId;
    if (previousHost === member?.id) return;
    s.hostId = member?.id;
    if (member) {
      if (s.lastHostId && s.lastHostId !== member.id) this.notice("host_changed", member);
      s.lastHostId = member.id;
    }
    this.touch();
  }

  private handover() {
    const candidates = [...this.state.members.values()].filter((m) => m.connected);
    candidates.sort(
      (a, b) =>
        Number(a.role === "watcher") - Number(b.role === "watcher") ||
        a.connectedSince - b.connectedSince ||
        a.joinedAt - b.joinedAt,
    );
    this.host(candidates[0]);
  }

  join(
    nickname: string,
    role: Role,
    resumeToken: string,
    bindingProof: string,
    now: number,
  ): Member | AckError {
    const s = this.state;
    if (s.closed) return fail("ROOM_NOT_FOUND");
    if (s.members.size >= ROOM_CAP) return fail("ROOM_FULL");
    if (s.settings.locked) return fail("ROOM_LOCKED");
    const nicknameKey = (name: string) => name.normalize("NFKC").toLowerCase();
    if (s.blocked.has(nicknameKey(nickname))) return fail("NICKNAME_BLOCKED");
    // Reserve room for every current seat to be kicked without forgetting earlier blocks.
    if (s.blocked.size + s.members.size >= MAX_ROOM_NICKNAME_BLOCKS) return fail("LIMIT_EXCEEDED");
    const used = new Set([...s.members.values()].map((m) => nicknameKey(m.nickname)));
    let name = nickname;
    for (let n = 2; used.has(nicknameKey(name)) || s.blocked.has(nicknameKey(name)); n++) {
      const suffix = ` ${n}`;
      name =
        nickname
          .slice(0, LIMITS.nicknameMax - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, "")
          .trimEnd() + suffix;
    }
    const member: Member = {
      id: this.rules.id(),
      nickname: name,
      role,
      resumeToken,
      bindingProof,
      connGen: 1,
      connected: true,
      connectedSince: now,
      joinedAt: now,
      awayAnnounced: false,
    };
    s.members.set(member.id, member);
    s.emptySince = undefined;
    this.notice("joined", member);
    if (!s.hostId) this.handover();
    this.touch(true);
    this.recheck(now);
    return member;
  }

  reconnect(member: Member, proof: string, now: number) {
    const wasConnected = member.connected;
    member.connGen++;
    member.bindingProof = proof;
    member.connected = true;
    member.connectedSince = now;
    member.awaySince = undefined;
    member.awayUntil = undefined;
    if (member.awayAnnounced) this.notice("back", member);
    member.awayAnnounced = false;
    this.state.emptySince = undefined;
    if (this.state.hostId === member.id) this.state.hostHandoverAt = undefined;
    if (!this.state.hostId) this.handover();
    this.touch(!wasConnected);
    this.recheck(now);
  }

  disconnect(member: Member, now: number) {
    const s = this.state;
    member.connected = false;
    member.awaySince = now;
    member.awayUntil = now + this.rules.timers.seatHoldMs;
    if (s.hostId === member.id) s.hostHandoverAt = now + this.rules.timers.hostHandoverMs;
    this.updateEmpty(now);
    this.touch(true);
    this.recheck(now);
  }

  private updateEmpty(now: number) {
    if (![...this.state.members.values()].some((m) => m.connected)) this.state.emptySince ??= now;
  }

  private remove(member: Member, now: number, kicked: boolean) {
    const s = this.state;
    s.members.delete(member.id);
    this.effects.push({ kind: "remove", memberId: member.id, kicked });
    this.notice(kicked ? "kicked" : "left", member);
    if (s.hostId === member.id) this.handover();
    const r = s.round;
    if (kicked) {
      s.blocked.add(member.nickname.normalize("NFKC").toLowerCase());
      if (r && !r.result) {
        if (s.phase === "wordVote") {
          r.entries = r.entries.filter((entry) => entry.memberId !== member.id);
          r.canvases.delete(member.id);
          r.wordVotes.delete(member.id);
        } else {
          r.kicked.add(member.id);
        }
        r.judging?.voters.delete(member.id);
        r.judging?.ballots.delete(member.id);
        const entry = r.entries.find((e) => e.memberId === member.id);
        if (entry) this.prune(entry.entryId, now);
      }
    }
    this.updateEmpty(now);
    this.touch(true);
  }

  private role(member: Member, role: Role) {
    if (this.state.phase === "lobby" || this.state.phase === "gameOver") {
      member.role = role;
      member.nextRole = undefined;
    } else {
      member.nextRole = role;
    }
    this.notice("role_changed", member);
    this.touch(true);
  }

  private reset() {
    const s = this.state;
    s.gameId = undefined;
    s.gameRounds = undefined;
    s.judgingPlan = undefined;
    s.round = undefined;
    s.archives = [];
    s.usedWords.clear();
    s.endedEarly = false;
  }

  private start(data: ParsedCommand<"game:start">, now: number): Reply {
    const plan = preview(this.state);
    if (data.revision !== plan.revision) return { ...fail("STALE_ROUND"), startPreview: plan };
    if (plan.connectedPlayers < MIN_PLAYERS) return fail("NOT_ENOUGH_PLAYERS");
    if (plan.wordCount < this.state.settings.rounds + WORD_OPTION_COUNT - 1)
      return fail("WORD_POOL_TOO_SMALL");
    if (plan.mode === "unscored" && !data.confirmUnscored)
      return { ...fail("CONFIRM_REQUIRED"), startPreview: plan };
    this.reset();
    this.state.lastGame = undefined;
    this.state.gameId = this.rules.id();
    this.state.gameRounds = this.state.settings.rounds;
    this.state.judgingPlan = { mode: plan.mode, aiFallback: plan.aiFallback };
    this.enterWordVote(now);
    return ok;
  }

  private enterWordVote(now: number) {
    const s = this.state;
    for (const m of s.members.values()) {
      m.role = m.nextRole ?? m.role;
      m.nextRole = undefined;
    }
    const entries = shuffled(
      [...s.members.values()]
        .filter((m) => m.role === "player")
        .map((m) => ({
          entryId: this.rules.id(),
          memberId: m.id,
          nickname: m.nickname,
        })),
      this.rules.rng,
    );
    const timerScale = s.settings.relaxedTimers ? RELAXED_SCALE : 1;
    s.round = {
      id: this.rules.id(),
      number: s.archives.length + 1,
      timerScale,
      entries,
      canvases: new Map(entries.map(({ memberId }) => [memberId, newCanvas()])),
      options: shuffled(
        wordPool(s.settings).filter((word) => !s.usedWords.has(word)),
        this.rules.rng,
      ).slice(0, WORD_OPTION_COUNT),
      wordVotes: new Map(),
      startsAt: now,
      submitted: new Map(),
      hidden: new Set(),
      kicked: new Set(),
      blurred: new Set(),
    };
    this.phase("wordVote", now + Math.round(this.rules.timers.wordVoteMs * timerScale));
  }

  private enterDrawing(now: number) {
    const s = this.state;
    const r = s.round!;
    const tallies = r.options.map(() => 0);
    for (const index of r.wordVotes.values()) tallies[index] = (tallies[index] ?? 0) + 1;
    const highest = Math.max(...tallies);
    const leaders = r.options.filter((_, i) => tallies[i] === highest);
    const chosen = leaders[Math.floor(this.rules.rng() * leaders.length)]!;
    const tied = highest && leaders.length > 1 ? leaders : [];
    r.wordResult = { options: r.options, tallies, tied, chosen, random: leaders.length > 1 };
    s.usedWords.add(chosen);
    r.startsAt = now + this.rules.timers.revealMs * (tied.length ? 2 : 1);
    const drawMs = this.rules.timers.drawingMsOverride ?? s.settings.drawTimeSec * 1000;
    this.phase("drawing", r.startsAt + Math.round(drawMs * r.timerScale));
  }

  private viableVoters(): Set<string> {
    const r = this.state.round!;
    const entries = r.entries.filter((e) => r.judging!.entries.has(e.entryId));
    return new Set(
      connectedVoters(this.state, r.canvases.keys()).filter((id) => entries.some((e) => e.memberId !== id)),
    );
  }

  private openBallot(now: number) {
    const r = this.state.round!;
    const j = r.judging!;
    j.mode = "players";
    j.voters = this.viableVoters();
    j.runnerUp = j.entries.size >= 4;
    j.ai = undefined;
    this.phase(
      "judging",
      now + Math.round(playerVoteDurationMs(j.entries.size, this.rules.timers) * r.timerScale),
    );
  }

  private insufficient(): UnscoredReason {
    return this.state.round!.judging!.entries.size === 0 ? "no_drawings" : "insufficient_drawings";
  }

  private enterJudging(cutoffAt: number) {
    const s = this.state;
    const r = s.round!;
    const t = this.rules.timers;
    r.cutoffAt = cutoffAt;
    const entries = r.entries.filter(
      ({ memberId }) =>
        !r.hidden.has(memberId) && !r.kicked.has(memberId) && canvasVisible(r.canvases.get(memberId)!),
    );
    r.judging = {
      mode: "ai",
      entries: new Set(entries.map((e) => e.entryId)),
      voters: new Set(),
      ballots: new Map(),
      reopened: new Set(),
      runnerUp: false,
    };
    const j = r.judging;
    const plan = s.judgingPlan!;
    if (j.entries.size < 2) return this.commit(cutoffAt, [], this.insufficient());
    if (plan.mode === "unscored") return this.commit(cutoffAt, [], "casual");
    if (plan.mode === "players") {
      if (this.viableVoters().size >= MIN_PLAYER_VOTERS) return this.openBallot(cutoffAt);
      if (s.judgeHealth === "down") return this.commit(cutoffAt, [], "judge_unavailable");
    }
    j.ai = {
      attempt: 1,
      attemptEndsAt: cutoffAt + Math.min(t.judgeAttemptMs, t.judgeTotalMs),
      totalEndsAt: cutoffAt + t.judgeTotalMs,
    };
    this.phase("judging");
  }

  private commit(now: number, ballots: Ballot[], reason?: UnscoredReason, feedback?: string) {
    const s = this.state;
    const r = s.round!;
    if (r.result) return;
    const j = r.judging!;
    const rows = r.entries.map((entry) => ({
      ...entry,
      blank: !canvasVisible(r.canvases.get(entry.memberId)!),
      kicked: r.kicked.has(entry.memberId),
      hidden: r.hidden.has(entry.memberId),
      submittedAt: r.submitted.get(entry.memberId) ?? r.cutoffAt!,
    }));
    r.result = {
      roundId: r.id,
      roundNumber: r.number,
      word: r.wordResult!.chosen,
      mode: reason ? "unscored" : j.mode,
      entries: tally(rows, ballots),
      ballotsCast: ballots.length,
      unscoredReason: reason,
      judgeUnavailable: j.fallbackApplied ? true : reason === "judge_unavailable" || undefined,
      fallbackApplied: j.fallbackApplied,
      feedback,
    };
    s.archives.push(r);
    this.phase("results", now + this.rules.timers.resultsMs);
  }

  resolveJudge(roundId: string, phaseGen: number, attempt: number, output: JudgeOutput, now: number) {
    const r = this.state.round;
    const j = r?.judging;
    if (
      this.state.phase !== "judging" ||
      r?.id !== roundId ||
      this.state.phaseGen !== phaseGen ||
      j?.ai?.attempt !== attempt
    )
      return;
    if (output.status === "ok" && j.entries.has(output.first)) {
      const second =
        output.second && output.second !== output.first && j.entries.has(output.second)
          ? output.second
          : undefined;
      this.commit(now, [{ first: output.first, second }], undefined, output.feedback);
    } else {
      this.aiFailed(now);
    }
  }

  private aiFailed(now: number) {
    const j = this.state.round!.judging!;
    const ai = j.ai!;
    if (j.entries.size < 2) return this.commit(now, [], this.insufficient());
    if (ai.attempt === 1 && now < ai.totalEndsAt) {
      ai.attempt = 2;
      ai.attemptEndsAt = Math.min(ai.totalEndsAt, now + this.rules.timers.judgeAttemptMs);
      this.touch();
      return;
    }
    if (
      this.state.judgingPlan!.aiFallback === "players_vote" &&
      this.viableVoters().size >= MIN_PLAYER_VOTERS
    ) {
      j.fallbackApplied = "players_vote";
      this.openBallot(now);
    } else {
      j.fallbackApplied = "unscored";
      this.commit(now, [], "judge_unavailable");
    }
  }

  private prune(entryId: string, now: number) {
    const r = this.state.round!;
    const j = r.judging;
    if (this.state.phase !== "judging" || !j?.entries.delete(entryId)) return;
    this.effects.push({ kind: "hidden", event: { roundId: r.id, entryId, phase: "prescore" } });
    for (const [voter, ballot] of j.ballots) {
      if (ballot.first === entryId) {
        j.ballots.delete(voter);
        j.reopened.add(voter);
      } else if (ballot.second === entryId) {
        delete ballot.second;
      }
    }
    if (j.entries.size < 2) this.commit(now, [], this.insufficient());
  }

  private recheck(now: number) {
    const s = this.state;
    const r = s.round;
    if (!r) return;
    if (s.phase === "wordVote" || (s.phase === "judging" && r.judging?.mode === "players")) {
      const word = s.phase === "wordVote";
      const voters = connectedVoters(s, word ? r.canvases.keys() : r.judging!.voters);
      const votes = word ? r.wordVotes : r.judging!.ballots;
      const allVoted = voters.length > 0 && voters.every((id) => votes.has(id));
      const close = allVoted
        ? ((word ? r.wordCloseAt : r.judging!.closeAt) ??
          Math.min(s.deadlineAt!, now + this.rules.timers.voteCloseBeatMs))
        : undefined;
      if (word) r.wordCloseAt = close;
      else r.judging!.closeAt = close;
    }
    if (s.phase === "drawing") {
      const open = [...r.canvases.keys()].filter((id) => !r.submitted.has(id) && s.members.has(id));
      const kind =
        !r.submitted.size || open.some((id) => s.members.get(id)!.connected)
          ? undefined
          : open.length
            ? "awayWait"
            : "grace";
      const previous = r.endCheck;
      if (!kind) r.endCheck = undefined;
      else if (previous?.kind !== kind) {
        const duration =
          kind === "grace" ? this.rules.timers.submitGraceMs : this.rules.timers.awayDrawerWaitMs;
        r.endCheck = {
          kind,
          since: now,
          endsAt: Math.min(s.deadlineAt!, previous?.endsAt ?? Infinity, now + duration),
        };
      }
    }
    if (s.phase === "results" && s.waitingAt !== undefined && preview(s).connectedPlayers >= MIN_PLAYERS)
      this.enterWordVote(now);
  }

  catchUp(now: number) {
    const s = this.state;
    const t = this.rules.timers;
    // Process wakes in chronological order so a later seat expiry cannot affect an earlier cutoff.
    for (let due = nextWake(s, this.rules); due <= now; due = nextWake(s, this.rules)) {
      for (const m of s.members.values())
        if (m.awayUntil !== undefined && m.awayUntil <= due) this.remove(m, due, false);
      if (s.hostHandoverAt !== undefined && s.hostHandoverAt <= due) this.handover();
      if (s.emptySince !== undefined && s.emptySince + t.emptyRoomMs <= due) {
        s.closed = true;
        this.touch();
        return;
      }
      for (const m of s.members.values()) {
        if (m.awaySince !== undefined && !m.awayAnnounced && m.awaySince + t.silentReconnectMs <= due) {
          m.awayAnnounced = true;
          this.notice("away", m);
          this.touch();
        }
      }
      this.recheck(due);
      const r = s.round;
      const deadline = s.deadlineAt ?? Infinity;
      if (s.phase === "wordVote" && Math.min(deadline, r!.wordCloseAt ?? Infinity) <= due)
        this.enterDrawing(due);
      else if (s.phase === "drawing") {
        const cutoff = Math.min(deadline, r!.endCheck?.endsAt ?? Infinity);
        if (cutoff <= due) this.enterJudging(cutoff);
      } else if (s.phase === "judging") {
        const j = r!.judging!;
        if (j.ai && j.ai.attemptEndsAt <= due) this.aiFailed(due);
        else if (j.mode === "players" && Math.min(deadline, j.closeAt ?? Infinity) <= due) {
          const ballots = [...j.ballots.values()];
          this.commit(due, ballots, ballots.length ? undefined : "no_ballots");
        }
      } else if (s.phase === "results") {
        if (deadline <= due) {
          if (r!.number === s.gameRounds) this.phase("gameOver");
          else if (preview(s).connectedPlayers >= MIN_PLAYERS) this.enterWordVote(due);
          else {
            this.phase("results");
            s.waitingAt = due + t.waitForPlayersMs;
          }
        } else if (s.waitingAt !== undefined && s.waitingAt <= due) this.endEarly();
      }
    }
  }

  private endEarly() {
    this.state.endedEarly = true;
    this.phase("gameOver");
  }

  dispatch(member: Member, action: Action, now: number): Reply {
    const s = this.state;
    const r = s.round;
    const { name, data } = action;
    if (s.closed || !member.connected || s.members.get(member.id) !== member) return fail("NOT_IN_ROOM");
    if (
      ("roundId" in data && data.roundId !== r?.id && name !== "room:hide") ||
      ("gameId" in data && data.gameId !== s.gameId)
    )
      return fail("STALE_ROUND");
    if (!TABLE[s.phase][name]) return fail("WRONG_PHASE");
    if (hostOnly.has(name) && member.id !== s.hostId) return fail("NOT_HOST");
    let result: Reply = ok;
    switch (name) {
      case "room:leave":
        this.remove(member, now, false);
        break;
      case "room:settings":
        s.settings = { ...s.settings, ...action.data };
        this.touch(true);
        break;
      case "room:role":
        this.role(member, action.data.role);
        break;
      case "room:host":
      case "room:move":
      case "room:kick": {
        const target = s.members.get(action.data.memberId);
        if (!target || target === member || (name === "room:host" && !target.connected))
          return fail("INVALID_TARGET");
        if (name === "room:move") this.role(target, "watcher");
        else if (name === "room:host") this.host(target);
        else {
          if (s.phase === "drawing" && r?.canvases.has(target.id)) {
            this.effects.push({
              kind: "hidden",
              event: { roundId: r.id, canvasId: target.id, phase: "prescore" },
            });
          }
          this.remove(target, now, true);
        }
        break;
      }
      case "game:start":
      case "game:rematch":
        return this.start(action.data, now);
      case "game:lobby": {
        const standings = roomStandings(s);
        s.lastGame = {
          standings,
          endedEarly: s.endedEarly,
          noWinner: !standings.some((row) => row.total > 0),
          roundsPlayed: s.archives.length,
        };
        this.reset();
        this.phase("lobby");
        break;
      }
      case "game:end":
        if (s.waitingAt === undefined) return fail("WRONG_PHASE");
        this.endEarly();
        break;
      case "vote:word":
        if (!r!.canvases.has(member.id)) return fail("INVALID_VOTE");
        r!.wordVotes.set(member.id, action.data.optionIndex);
        this.touch();
        break;
      case "canvas:view":
      case "canvas:sync":
        this.effects.push({
          kind: name === "canvas:view" ? "view" : "sync",
          memberId: member.id,
          ids: action.data.canvasIds,
        });
        break;
      case "canvas:mut":
      case "drawing:submit": {
        const log = r!.canvases.get(member.id);
        if (!log || now < r!.startsAt) return fail("WRONG_PHASE");
        if (r!.submitted.has(member.id)) return fail("ALREADY_SUBMITTED");
        if (name === "canvas:mut") {
          const { seq, mut } = action.data;
          result = mutate(log, seq, mut);
          if (result.ok && !result.dup) {
            this.state.revision++;
            this.effects.push({ kind: "mutation", item: { canvasId: member.id, seq, mut } });
          }
        } else {
          if (action.data.throughSeq !== log.lastSeq)
            return { ...fail("OUT_OF_SEQUENCE"), expected: log.lastSeq };
          if (!canvasVisible(log)) return fail("EMPTY_DRAWING");
          r!.submitted.set(member.id, now);
          this.effects.push({ kind: "sync", memberId: member.id });
          result = { ok: true, submittedAt: now };
          this.touch();
        }
        break;
      }
      case "judge:vote": {
        const j = r!.judging!;
        const { first, second } = action.data;
        const own = r!.entries.find((e) => e.memberId === member.id)?.entryId;
        if (j.mode !== "players") return fail("WRONG_PHASE");
        if (
          !j.voters.has(member.id) ||
          j.ballots.has(member.id) ||
          first === own ||
          !j.entries.has(first) ||
          (second && (!j.runnerUp || second === own || second === first || !j.entries.has(second)))
        )
          return fail("INVALID_VOTE");
        j.ballots.set(member.id, { first, second });
        j.reopened.delete(member.id);
        this.touch();
        break;
      }
      case "room:hide": {
        const targetRound =
          s.phase === "gameOver"
            ? s.archives.find((a) => a.id === action.data.roundId)
            : r?.id === action.data.roundId
              ? r
              : undefined;
        if (!targetRound) return fail("STALE_ROUND");
        const target = action.data.target;
        if (s.phase === "drawing") {
          if (!canSeeLive(s, member) || (!canSeeCanvas(s, member, target) && target !== member.id))
            return fail("INVALID_TARGET");
          if (!targetRound.canvases.has(target)) return fail("INVALID_TARGET");
          targetRound.hidden.add(target);
          this.effects.push({
            kind: "hidden",
            event: { roundId: targetRound.id, canvasId: target, phase: "prescore" },
          });
        } else {
          if (!targetRound.judging?.entries.has(target)) return fail("INVALID_TARGET");
          const entry = targetRound.entries.find((e) => e.entryId === target)!;
          if (targetRound.result) {
            targetRound.blurred.add(target);
            this.effects.push({
              kind: "hidden",
              event: { roundId: targetRound.id, entryId: target, phase: "postscore" },
            });
          } else {
            targetRound.hidden.add(entry.memberId);
            this.prune(target, now);
          }
        }
        this.touch();
        break;
      }
      case "gallery:get": {
        const roundNumber = action.data.roundNumber;
        if (
          s.phase === "gameOver"
            ? !s.archives.some((a) => a.number === roundNumber)
            : r?.number !== roundNumber
        )
          return fail("STALE_ROUND");
        this.effects.push({ kind: "gallery", memberId: member.id, roundNumber });
        break;
      }
    }
    if (result.ok) this.recheck(now);
    return result;
  }

  judgeInput() {
    const r = this.state.round!;
    const j = r.judging!;
    return {
      roundId: r.id,
      roundNumber: r.number,
      attempt: j.ai!.attempt,
      word: r.wordResult!.chosen,
      entries: r.entries
        .filter((e) => j.entries.has(e.entryId))
        .map((e) => ({
          entryId: e.entryId,
          strokes: materialize(r.canvases.get(e.memberId)!),
        })),
    };
  }
}
