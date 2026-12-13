import { POINTS } from "@doodle/protocol";
import type { Ballot, ResultEntry, Standing } from "@doodle/protocol";

import type { RoomState } from "./state";

export function roomStandings(state: RoomState): Standing[] {
  return standings(
    state.archives.flatMap((round) => (round.result ? [round.result.entries] : [])),
    [...state.members.values()].filter((member) => member.role === "player"),
  );
}

function rank<T extends { rank: number }>(rows: T[], compare: (a: T, b: T) => number): T[] {
  rows.sort(compare);
  let place = 0;
  return rows.map((row, index) => {
    if (!index || compare(rows[index - 1]!, row)) place = index + 1;
    return { ...row, rank: place };
  });
}

export function tally(
  rows: Omit<ResultEntry, "points" | "firstPicks" | "secondPicks" | "rank">[],
  ballots: Ballot[],
): ResultEntry[] {
  const counted = rows.map((row) => {
    const firstPicks = ballots.filter((vote) => vote.first === row.entryId).length;
    const secondPicks = ballots.filter((vote) => vote.second === row.entryId).length;
    return {
      ...row,
      firstPicks,
      secondPicks,
      points: POINTS.first * firstPicks + POINTS.second * secondPicks,
      rank: 0,
    };
  });
  return rank(
    counted,
    (a, b) => b.points - a.points || b.firstPicks - a.firstPicks || a.submittedAt - b.submittedAt,
  );
}

export function standings(
  rounds: readonly ResultEntry[][],
  members: Iterable<{ id: string; nickname: string }>,
): Standing[] {
  const totals = new Map<string, Standing>();
  for (const person of members) {
    totals.set(person.id, {
      memberId: person.id,
      nickname: person.nickname,
      total: 0,
      firstPicks: 0,
      rank: 0,
    });
  }
  for (const rows of rounds) {
    for (const row of rows) {
      const current = totals.get(row.memberId) ?? {
        memberId: row.memberId,
        nickname: row.nickname,
        total: 0,
        firstPicks: 0,
        rank: 0,
      };
      current.total += row.points;
      current.firstPicks += row.firstPicks;
      totals.set(row.memberId, current);
    }
  }
  return rank([...totals.values()], (a, b) => b.total - a.total || b.firstPicks - a.firstPicks);
}
