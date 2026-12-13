import { PROTOCOL_VERSION } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";
import { connectedVoters, preview } from "./machine";
import { standings } from "./scoring";
import type { Member, RoomState, Rules } from "./state";
import { canSeeLive } from "./visibility";

export function project(s: RoomState, member: Member, now: number, { timers }: Rules): RoomSnapshot {
  const r = s.round;
  const j = r?.judging;
  const inRound = r?.canvases.has(member.id) ?? false;
  const submitted = r?.submitted.has(member.id) ?? false;
  const live = canSeeLive(s, member);
  const totals = () =>
    standings(
      s.archives.flatMap((a) => (a.result ? [a.result.entries] : [])),
      [...s.members.values()].filter((m) => m.role === "player"),
    );
  let view: RoomSnapshot["view"];
  let deadlineAt = s.deadlineAt;
  switch (s.phase) {
    case "lobby":
      view = { phase: "lobby" };
      break;
    case "wordVote": {
      const voters = connectedVoters(s, r!.canvases.keys());
      deadlineAt = r!.wordCloseAt ?? deadlineAt;
      view = {
        phase: "wordVote",
        options: r!.options,
        eligibleCount: voters.length,
        votedDots: voters.map((id) => r!.wordVotes.has(id)).sort(),
      };
      break;
    }
    case "drawing": {
      const check = r!.endCheck;
      view = {
        phase: "drawing",
        word: r!.wordResult!.chosen,
        wordResult: r!.wordResult!,
        submittedCount: r!.submitted.size,
        participantCount: r!.canvases.size,
        hidden: live ? [...new Set([...r!.hidden, ...r!.kicked])].filter((id) => id !== member.id) : [],
        endCheck: check && {
          kind: check.kind,
          endsAt: check.endsAt,
          waitingFor:
            check.kind === "awayWait" && live
              ? [...r!.canvases.keys()].filter((id) => {
                  const away = s.members.get(id)?.awaySince;
                  return (
                    !r!.submitted.has(id) && away !== undefined && now - away >= timers.silentReconnectMs
                  );
                })
              : [],
        },
      };
      break;
    }
    case "judging": {
      const voters = connectedVoters(s, j!.voters);
      const own = r!.entries.find((e) => e.memberId === member.id);
      const ballot = j!.ballots.get(member.id);
      deadlineAt = j!.closeAt ?? j!.ai?.attemptEndsAt ?? deadlineAt;
      view = {
        phase: "judging",
        word: r!.wordResult!.chosen,
        effectiveMode: j!.mode,
        aiStatus: j!.ai
          ? j!.ai.attempt === 1
            ? "judging"
            : "retrying"
          : j!.fallbackApplied
            ? "fallback"
            : undefined,
        fallbackApplied: j!.fallbackApplied,
        entryIds: [...j!.entries],
        ownEntryId: own && j!.entries.has(own.entryId) ? own.entryId : undefined,
        runnerUp: j!.runnerUp,
        eligibleCount: voters.length,
        votedDots: voters.map((id) => j!.ballots.has(id)).sort(),
        yourBallot: {
          ...ballot,
          status: ballot
            ? "cast"
            : j!.reopened.has(member.id)
              ? "reopened"
              : j!.voters.has(member.id)
                ? "none"
                : "ineligible",
        },
      };
      break;
    }
    case "results":
      deadlineAt = s.waitingAt ?? deadlineAt;
      view = {
        ...r!.result!,
        phase: "results",
        standings: totals(),
        waiting: s.waitingAt === undefined ? undefined : { deadlineAt: s.waitingAt },
      };
      break;
    case "gameOver": {
      const best = new Map<
        string,
        {
          row: NonNullable<NonNullable<RoomState["round"]>["result"]>["entries"][number];
          roundNumber: number;
        }
      >();
      for (const round of s.archives)
        for (const row of round.result!.entries) {
          if (!round.judging?.entries.has(row.entryId)) continue;
          const previous = best.get(row.memberId)?.row;
          if (
            !previous ||
            row.points > previous.points ||
            (row.points === previous.points && row.firstPicks > previous.firstPicks)
          )
            best.set(row.memberId, { row, roundNumber: round.number });
        }
      const standings = totals();
      view = {
        phase: "gameOver",
        standings,
        endedEarly: s.endedEarly,
        noWinner: !standings.some((row) => row.total > 0),
        roundsSummary: s.archives.map((a) => a.result!),
        bestOfEach: [...best.values()].map(({ row, roundNumber }) => ({
          memberId: row.memberId,
          entryId: row.entryId,
          roundNumber,
          gameId: s.gameId!,
        })),
      };
      break;
    }
  }
  return {
    v: PROTOCOL_VERSION,
    roomCode: s.code,
    gameId: s.gameId ?? null,
    revision: s.revision,
    phase: s.phase,
    phaseGen: s.phaseGen,
    roundId: r?.id ?? null,
    roundNumber: r?.number ?? 0,
    totalRounds: s.gameRounds ?? s.settings.rounds,
    settings: s.settings,
    serverNow: now,
    startsAt: r?.startsAt ?? null,
    deadlineAt: deadlineAt ?? null,
    judgeHealth: s.judgeHealth,
    startPreview: s.phase === "lobby" || s.phase === "gameOver" ? preview(s) : null,
    hostId: s.hostId ?? null,
    roster: [...s.members.values()].map((m) => ({
      memberId: m.id,
      nickname: m.nickname,
      role: m.role,
      nextRole: m.nextRole,
      connected: m.connected,
      awaySince: m.awaySince,
      joinedAt: m.joinedAt,
      inRound: r?.canvases.has(m.id) ?? false,
      submitted: r?.submitted.has(m.id) ?? false,
    })),
    you: {
      memberId: member.id,
      role: member.role,
      inRound,
      isHost: member.id === s.hostId,
      submitted,
      canSeeLive: live,
      optionIndex: s.phase === "wordVote" ? r?.wordVotes.get(member.id) : undefined,
    },
    view,
  };
}
