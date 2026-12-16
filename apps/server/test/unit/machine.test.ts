import { playerVoteDurationMs, TIMERS } from "@doodle/protocol";
import { describe, expect, it } from "vitest";
import { Machine, TABLE, preview } from "../../src/core/machine";
import type { Action } from "../../src/core/machine";
import { project } from "../../src/core/project";
import { seeded } from "../../src/core/rng";
import { FakeScheduler } from "../../src/core/scheduler";
import { newRoom } from "../../src/core/state";
import type { Member, Rules } from "../../src/core/state";
import { nextWake } from "../../src/core/wake";
import { wordPool } from "../../src/core/words";
import { bank } from "../../src/words/bank";
import { point } from "../helpers/points";

function setup(count = 2, settings: Partial<ReturnType<typeof newRoom>["settings"]> = {}) {
  const clock = new FakeScheduler(0);
  let counter = 0;
  const rules: Rules = {
    timers: { ...TIMERS, drawingMsOverride: 90_000 },
    id: () => "id" + ++counter,
    rng: seeded("test"),
  };
  const state = newRoom("ABCD", 0, "ok");
  Object.assign(state.settings, settings);
  const machine = new Machine(state, rules);
  const members = Array.from(
    { length: count },
    (_, i) => machine.join(String.fromCharCode(65 + i), "player", "token", "proof", 0) as Member,
  );
  const command = (member: Member, action: Action) => {
    machine.catchUp(clock.now());
    return machine.dispatch(member, action, clock.now());
  };
  const start = () => command(members[0]!, { name: "game:start", data: { revision: state.previewRevision } });
  const drawing = () => {
    expect(start()).toEqual({ ok: true });
    clock.advance(state.deadlineAt!);
    machine.catchUp(clock.now());
    clock.advance(state.round!.startsAt - clock.now());
    return state.round!.startsAt;
  };
  return { state, machine, members, rules, clock, command, start, drawing };
}

it("bounds lifetime nickname blocks while allowing existing seats to be kicked or resumed", () => {
  const { state, machine, members, command } = setup();
  for (let i = 0; i < 1022; i++) state.blocked.add("blocked " + i);
  expect(machine.join("Fresh", "player", "token", "proof", 0)).toMatchObject({ code: "LIMIT_EXCEEDED" });
  const [host, guest] = members as [Member, Member];
  machine.disconnect(guest, 0);
  machine.reconnect(guest, "replacement proof", 1);
  expect(guest.connected).toBe(true);
  expect(command(host, { name: "room:kick", data: { memberId: guest.id } })).toEqual({ ok: true });
  expect(machine.join("b", "player", "token", "proof", 1)).toMatchObject({ code: "NICKNAME_BLOCKED" });
  expect(machine.join("Fresh", "player", "token", "proof", 1)).toMatchObject({ code: "LIMIT_EXCEEDED" });
});

describe("D12b drawing cutoff scenarios", () => {
  const submit = (person: number, second: number) => ({ person, second, action: "submit" as const });
  const drop = (person: number, second: number) => ({ person, second, action: "drop" as const });
  const back = (person: number, second: number) => ({ person, second, action: "back" as const });
  const kick = (person: number, second: number) => ({ person, second, action: "kick" as const });

  const cases = [
    { id: 1, events: [submit(0, 10), submit(1, 20), submit(2, 40)], end: 43, size: 3 },
    { id: 2, events: [drop(2, 5), submit(0, 10), submit(1, 20)], end: 30, size: 3 },
    { id: 3, events: [submit(0, 10), drop(1, 50)], end: 60, size: 2 },
    { id: 4, events: [submit(0, 10), drop(1, 50), back(1, 53)], end: 90, size: 2 },
    { id: 5, events: [submit(0, 10), drop(1, 50), back(1, 53), submit(1, 70)], end: 73, size: 2 },
    { id: 6, events: [submit(0, 10), drop(1, 50), kick(1, 55)], end: 58, size: 2 },
    { id: 7, events: [submit(0, 10), drop(1, 85)], end: 90, size: 2 },
    { id: 8, events: [drop(0, 20), drop(1, 30)], end: 90, size: 2 },
    { id: 9, events: [submit(0, 10), drop(1, 50), back(1, 52), drop(1, 55)], end: 65, size: 2 },
    { id: 10, events: [submit(0, 10), drop(1, 89), back(1, 92)], end: 90, size: 2 },
  ];
  it.each(cases)("scenario $id cuts off at t=$end seconds", ({ id, events, end, size }) => {
    const { machine, state, members, rules, clock, drawing, command } = setup(size);
    const start = drawing();
    const roundId = state.round!.id;
    const at = (s: number) => {
      clock.advance(start + 1000 * s - clock.now());
      machine.catchUp(clock.now());
    };
    for (const member of members)
      expect(command(member, { name: "canvas:mut", data: { roundId, seq: 1, mut: point() } })).toEqual({
        ok: true,
      });
    const eventsBeforeCutoff = events.filter((event) => event.second < end);
    for (const { action, person, second } of eventsBeforeCutoff) {
      at(second);
      const member = members[person]!;
      if (action === "submit")
        expect(command(member, { name: "drawing:submit", data: { roundId, throughSeq: 1 } }).ok).toBe(true);
      if (action === "drop") machine.disconnect(member, clock.now());
      if (action === "back") {
        machine.reconnect(member, "new-proof", clock.now());
        expect(state.round!.endCheck).toBeUndefined();
        expect(
          machine.effects.some(
            (e) => e.kind === "notice" && (e.notice.kind === "away" || e.notice.kind === "back"),
          ),
        ).toBe(false);
      }
      if (action === "kick")
        expect(command(members[0]!, { name: "room:kick", data: { memberId: member.id } }).ok).toBe(true);
    }
    if (id === 3) {
      at(54.999);
      const before = project(state, members[0]!, clock.now(), rules).view;
      expect(before.phase === "drawing" && before.endCheck?.waitingFor).toEqual([]);
      at(55);
      const after = project(state, members[0]!, clock.now(), rules).view;
      expect(after.phase === "drawing" && after.endCheck?.waitingFor).toEqual([members[1]!.id]);
    }
    at(end - 0.001);
    expect(state.phase).toBe("drawing");
    at(end);
    expect(state.phase).not.toBe("drawing");
    expect(state.round!.cutoffAt).toBe(start + 1000 * end);
    if (id === 10) {
      at(92);
      machine.reconnect(members[1]!, "new-proof", clock.now());
      expect(state.round!.judging!.entries.size).toBe(2);
      expect(machine.effects.some((e) => e.kind === "notice" && e.notice.kind === "away")).toBe(false);
    }
  });
});

describe("room transitions", () => {
  it("previews and preserves state when the preview is stale or casual play is unconfirmed", () => {
    const { machine, state, members, start, command } = setup();
    expect(preview(state).mode).toBe("ai");
    const previous = state.previewRevision;
    machine.setHealth("down");
    expect(preview(state).mode).toBe("unscored");
    expect(command(members[0]!, { name: "game:start", data: { revision: previous } })).toMatchObject({
      code: "STALE_ROUND",
    });
    expect(start()).toMatchObject({ code: "CONFIRM_REQUIRED" });
    expect(state.phase).toBe("lobby");
    expect(
      command(members[0]!, {
        name: "game:start",
        data: { revision: state.previewRevision, confirmUnscored: true },
      }),
    ).toEqual({ ok: true });
    machine.setHealth("ok");
    expect(state.judgingPlan?.mode).toBe("unscored");
  });

  it("resolves an unhealthy requested AI to Players when three people can play", () => {
    const { state, machine, start } = setup(3, { judgeMode: "ai", aiFallback: "unscored" });
    machine.setHealth("down");
    expect(preview(state)).toMatchObject({ mode: "players", switched: true });
    expect(start().ok).toBe(true);
    expect(state.judgingPlan).toEqual({ mode: "players", aiFallback: "unscored" });
  });

  it("requires rounds + 3 words and limits settings to the host and permitted phases", () => {
    const {
      members: [a, b],
      start,
      command,
    } = setup(2, { categories: [], customWords: ["apple"] });
    expect(start()).toMatchObject({ code: "WORD_POOL_TOO_SMALL" });
    expect(command(b!, { name: "room:settings", data: { categories: ["food"] } })).toMatchObject({
      code: "NOT_HOST",
    });
    expect(command(a!, { name: "room:settings", data: { categories: ["food"] } })).toEqual({ ok: true });
    expect(start().ok).toBe(true);
    expect(command(a!, { name: "room:settings", data: {} })).toMatchObject({ code: "WRONG_PHASE" });
    expect(command(a!, { name: "vote:word", data: { roundId: "stale", optionIndex: 0 } })).toMatchObject({
      code: "STALE_ROUND",
    });
    expect(TABLE.judging["gallery:get"]).toBe(true);
  });

  it("plays a Places-only five-round game with four fresh options every round", () => {
    const { state, machine, clock, start } = setup(2, { categories: ["places"], rounds: 5 });
    const places = [...bank.places];
    expect(new Set(places).size).toBe(8);
    expect(places).toHaveLength(8);
    expect([...new Set(wordPool(state.settings))].sort()).toEqual([...places].sort());
    expect(start()).toEqual({ ok: true });
    const chosen: string[] = [];
    for (let number = 1; number <= 5; number++) {
      expect(state.phase).toBe("wordVote");
      expect(state.round!.number).toBe(number);
      const options = [...state.round!.options];
      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(4);
      for (const word of options) expect(places).toContain(word);
      for (const word of chosen) expect(options).not.toContain(word);
      if (number === 5) expect([...options].sort()).toEqual(places.filter((w) => !chosen.includes(w)).sort());
      const advance = () => {
        clock.advance(state.deadlineAt! - clock.now());
        machine.catchUp(clock.now());
      };
      advance();
      const picked = state.round!.wordResult!.chosen;
      expect(options).toContain(picked);
      chosen.push(picked);
      for (let step = 0; step < 10 && number < 5 && state.round!.number === number; step++) advance();
    }
    expect(chosen).toHaveLength(5);
    expect(new Set(chosen).size).toBe(5);
  });

  it("arms word-vote early close from connected turnout and cancels when a non-voter returns", () => {
    const {
      state,
      machine,
      members: [a, b],
      start,
      command,
      clock,
      rules,
    } = setup();
    start();
    const roundId = state.round!.id;
    expect(state.round!.options).toHaveLength(4);
    command(a!, { name: "vote:word", data: { roundId, optionIndex: 0 } });
    machine.disconnect(b!, clock.now());
    expect(nextWake(state, rules)).toBe(2000);
    clock.advance(1000);
    machine.reconnect(b!, "next", clock.now());
    expect(nextWake(state, rules)).toBe(15000);
    command(b!, { name: "vote:word", data: { roundId, optionIndex: 1 } });
    expect(nextWake(state, rules)).toBe(3000);
    machine.catchUp(3000);
    expect(state.round!.wordResult).toMatchObject({ tallies: [1, 1, 0, 0], random: true });
    expect(state.round!.options.slice(0, 2)).toContain(state.round!.wordResult!.chosen);
    expect(state.round!.startsAt).toBe(6000);
  });

  it.each([45, 60, 90] as const)("scales %is drawing time and preserves the reveal timer", (drawTimeSec) => {
    const { state, machine, rules, start } = setup(2, { drawTimeSec, relaxedTimers: true });
    delete rules.timers.drawingMsOverride;
    expect(start().ok).toBe(true);
    expect(state.deadlineAt).toBe(22500);
    machine.catchUp(22500);
    expect(state.round!.wordResult).toMatchObject({ tallies: [0, 0, 0, 0], tied: [], random: true });
    expect(state.round!.options).toContain(state.round!.wordResult!.chosen);
    expect(state.round!.startsAt).toBe(24000);
    expect(state.deadlineAt).toBe(24000 + drawTimeSec * 1500);
  });

  it("scales the player ballot after applying the vote duration cap", () => {
    const { state, machine, members, rules, command, drawing } = setup(3, { relaxedTimers: true });
    rules.timers.voteBaseMs = rules.timers.voteCapMs + 1000;
    drawing();
    const roundId = state.round!.id;
    for (const member of members) {
      expect(command(member, { name: "canvas:mut", data: { roundId, seq: 1, mut: point() } }).ok).toBe(true);
    }
    const cutoff = state.deadlineAt!;
    machine.catchUp(cutoff);
    expect(state.round!.judging?.mode).toBe("players");
    expect(playerVoteDurationMs(3, rules.timers)).toBe(rules.timers.voteCapMs);
    expect(state.deadlineAt).toBe(cutoff + Math.round(rules.timers.voteCapMs * 1.5));
  });

  it("keeps a staged move blind and rejects a blind host's hide", () => {
    const {
      state,
      members: [a, b],
      clock,
      rules,
      command,
      drawing,
    } = setup();
    drawing();
    const roundId = state.round!.id;
    expect(command(a!, { name: "room:move", data: { memberId: b!.id } }).ok).toBe(true);
    expect(b).toMatchObject({ role: "player", nextRole: "watcher" });
    expect(project(state, b!, clock.now(), rules).you.canSeeLive).toBe(false);
    expect(command(a!, { name: "room:hide", data: { roundId, target: b!.id } })).toMatchObject({
      code: "INVALID_TARGET",
    });
  });

  it("drops late judge results, times out each attempt and commits the fallback once", () => {
    const { state, machine, members, clock, command, drawing } = setup(2, { aiFallback: "unscored" });
    drawing();
    const round = state.round!;
    for (const member of members)
      command(member, { name: "canvas:mut", data: { roundId: round.id, seq: 1, mut: point() } });
    const deadline = state.deadlineAt!;
    clock.advance(deadline - clock.now());
    expect(
      command(members[0]!, { name: "drawing:submit", data: { roundId: round.id, throughSeq: 1 } }),
    ).toMatchObject({ code: "WRONG_PHASE" });
    const gen = state.phaseGen;
    const result = { status: "ok", first: round.entries[0]!.entryId } as const;
    machine.catchUp(deadline + 10000);
    expect(round.judging?.ai?.attempt).toBe(2);
    machine.resolveJudge(round.id, gen, 1, result, deadline + 10000);
    expect(state.phase).toBe("judging");
    machine.catchUp(deadline + 20000);
    machine.resolveJudge(round.id, gen, 2, result, deadline + 20000);
    expect(state.archives).toHaveLength(1);
    expect(round.result).toMatchObject({ unscoredReason: "judge_unavailable", fallbackApplied: "unscored" });
  });

  it("retries an AI pick removed by moderation using survivors, then commits exactly once", () => {
    const { state, machine, members, clock, command, drawing } = setup(3, { judgeMode: "ai" });
    drawing();
    const round = state.round!;
    for (const member of members)
      command(member, { name: "canvas:mut", data: { roundId: round.id, seq: 1, mut: point() } });
    clock.advance(state.deadlineAt! - clock.now());
    machine.catchUp(clock.now());
    const gen = state.phaseGen;
    const [removed, first] = round.entries;
    command(members[0]!, { name: "room:hide", data: { roundId: round.id, target: removed!.entryId } });
    machine.resolveJudge(round.id, gen, 1, { status: "ok", first: removed!.entryId }, clock.now());
    expect(machine.judgeInput().entries.map((entry) => entry.entryId)).not.toContain(removed!.entryId);
    machine.resolveJudge(
      round.id,
      gen,
      2,
      { status: "ok", first: first!.entryId, second: removed!.entryId },
      clock.now(),
    );
    expect(round.result?.entries.find((entry) => entry.entryId === removed!.entryId)).toMatchObject({
      hidden: true,
      points: 0,
    });
    expect(round.result?.entries.find((entry) => entry.entryId === first!.entryId)?.points).toBe(2);
  });

  it("clears consumed deadlines in results waiting and rechecks staged roles", () => {
    const {
      state,
      machine,
      members: [a, b],
      clock,
      command,
      drawing,
      rules,
    } = setup();
    drawing();
    clock.advance(state.deadlineAt! - clock.now());
    machine.catchUp(clock.now());
    command(b!, { name: "room:role", data: { role: "watcher" } });
    clock.advance(state.deadlineAt! - clock.now());
    machine.catchUp(clock.now());
    expect(state.phase).toBe("results");
    expect(state.deadlineAt).toBeUndefined();
    expect(nextWake(state, rules)).toBe(clock.now() + TIMERS.waitForPlayersMs);
    command(b!, { name: "room:role", data: { role: "player" } });
    expect(state.phase).toBe("wordVote");
    expect(state.round!.number).toBe(2);
    expect(a!.id).toBe(state.hostId);
    expect(state.round!.options).not.toContain(state.archives[0]!.wordResult!.chosen);
  });

  it("hands over after the disconnect delay, keeps the seat, and expires it later", () => {
    const {
      state,
      machine,
      members: [a, b],
    } = setup();
    machine.disconnect(a!, 0);
    machine.catchUp(29999);
    expect(state.hostId).toBe(a!.id);
    machine.catchUp(30000);
    expect(state.hostId).toBe(b!.id);
    expect(state.members.has(a!.id)).toBe(true);
    machine.catchUp(120000);
    expect(state.members.has(a!.id)).toBe(false);
  });
});

it("keeps the player-ballot deadline fixed as eligible voters disconnect, return and are kicked", () => {
  const { state, machine, members, clock, command, drawing, rules } = setup(4);
  drawing();
  const roundId = state.round!.id;
  for (const member of members)
    command(member, { name: "canvas:mut", data: { roundId, seq: 1, mut: point() } });
  clock.advance(state.deadlineAt! - clock.now());
  machine.catchUp(clock.now());
  expect(state.phase).toBe("judging");
  const [a, b, c, d] = members as [Member, Member, Member, Member];
  const originalDeadline = state.deadlineAt;
  machine.disconnect(b, clock.now());
  for (const member of [a, c, d]) {
    const first = state.round!.entries.find((entry) => entry.memberId !== member.id)!.entryId;
    expect(command(member, { name: "judge:vote", data: { roundId, first } })).toEqual({ ok: true });
  }
  expect(nextWake(state, rules)).toBe(clock.now() + rules.timers.voteCloseBeatMs);
  const before = project(state, a, clock.now(), rules).view;
  expect(before).toMatchObject({ eligibleCount: 3, votedDots: [true, true, true] });
  clock.advance(500);
  machine.reconnect(b, "rotated", clock.now());
  expect(nextWake(state, rules)).toBe(originalDeadline);
  expect(project(state, a, clock.now(), rules).view).toMatchObject({
    eligibleCount: 4,
    votedDots: [false, true, true, true],
  });
  command(a, { name: "room:kick", data: { memberId: b.id } });
  expect(state.deadlineAt).toBe(originalDeadline);
});

it("cancels a handover on resume, rejects an away manual target, and falls back to a watcher", () => {
  const {
    state,
    machine,
    members: [a, b, c],
    clock,
    command,
  } = setup(3);
  command(c!, { name: "room:role", data: { role: "watcher" } });
  machine.disconnect(a!, 0);
  expect(state.hostHandoverAt).toBe(TIMERS.hostHandoverMs);
  clock.advance(10_000);
  machine.reconnect(a!, "rotated", clock.now());
  expect(state.hostHandoverAt).toBeUndefined();
  machine.disconnect(b!, clock.now());
  expect(command(a!, { name: "room:host", data: { memberId: b!.id } })).toMatchObject({
    code: "INVALID_TARGET",
  });
  expect(command(a!, { name: "room:leave", data: {} })).toEqual({ ok: true });
  expect(state.hostId).toBe(c!.id);
});

it("removes the remaining ballot and publishes one unscored round when pruning drops below two drawings", () => {
  const { state, machine, members, clock, command, drawing } = setup(3);
  drawing();
  const roundId = state.round!.id;
  for (const member of members.slice(0, 2)) {
    command(member, { name: "canvas:mut", data: { roundId, seq: 1, mut: point() } });
  }
  clock.advance(state.deadlineAt! - clock.now());
  machine.catchUp(clock.now());
  expect(state.phase).toBe("judging");
  const target = [...state.round!.judging!.entries][0]!;
  expect(command(members[0]!, { name: "room:hide", data: { roundId, target } })).toEqual({ ok: true });
  expect(state.phase).toBe("results");
  expect(state.archives).toHaveLength(1);
  expect(state.round?.result).toMatchObject({ unscoredReason: "insufficient_drawings", ballotsCast: 0 });
});

it.each([
  ["lobby", ["room:settings", "room:role", "game:start"]],
  ["wordVote", ["vote:word"]],
  ["drawing", ["canvas:mut", "drawing:submit", "canvas:sync", "canvas:view", "room:hide"]],
  ["judging", ["gallery:get", "judge:vote", "room:hide"]],
  ["results", ["gallery:get", "room:role", "room:hide", "game:end"]],
  ["gameOver", ["gallery:get", "room:role", "room:hide", "room:settings", "game:rematch", "game:lobby"]],
] as const)("enforces the command allowlist in %s", (phase, scopedCommands) => {
  const {
    state,
    machine,
    members: [host, guest],
    clock,
    drawing,
  } = setup();
  drawing();
  state.phase = phase;
  const roundId = state.round!.id;
  const gameId = state.gameId!;
  const sample: Action[] = [
    { name: "room:settings", data: {} },
    { name: "room:role", data: { role: "watcher" } },
    { name: "game:start", data: { revision: state.previewRevision } },
    { name: "vote:word", data: { roundId, optionIndex: 0 } },
    { name: "canvas:mut", data: { roundId, seq: 1, mut: point() } },
    { name: "drawing:submit", data: { roundId, throughSeq: 0 } },
    { name: "canvas:sync", data: { roundId } },
    { name: "canvas:view", data: { roundId, canvasIds: [] } },
    { name: "room:hide", data: { roundId, target: guest!.id } },
    { name: "gallery:get", data: { gameId, roundNumber: 1 } },
    { name: "judge:vote", data: { roundId, first: "entry" } },
    { name: "game:end", data: { gameId } },
    { name: "game:rematch", data: { gameId, revision: state.previewRevision } },
    { name: "game:lobby", data: { gameId } },
  ];
  for (const action of sample) {
    if ((scopedCommands as readonly string[]).includes(action.name)) {
      expect(TABLE[phase][action.name]).toBe(true);
      if (action.name.startsWith("game:") || ["room:settings", "room:hide"].includes(action.name)) {
        expect(machine.dispatch(guest!, action, clock.now())).toMatchObject({ code: "NOT_HOST" });
      }
    } else {
      expect(machine.dispatch(host!, action, clock.now())).toMatchObject({ code: "WRONG_PHASE" });
    }
  }
});

it("lets the host end a waiting game early after keeping the published round", () => {
  const {
    state,
    machine,
    members: [a, b],
    clock,
    command,
    drawing,
  } = setup();
  drawing();
  const gameId = state.gameId!;
  clock.advance(state.deadlineAt! - clock.now());
  machine.catchUp(clock.now());
  expect(command(a!, { name: "game:end", data: { gameId } })).toMatchObject({ code: "WRONG_PHASE" });
  command(b!, { name: "room:role", data: { role: "watcher" } });
  clock.advance(state.deadlineAt! - clock.now());
  machine.catchUp(clock.now());
  expect(state.waitingAt).toBeDefined();
  expect(command(a!, { name: "game:end", data: { gameId } })).toEqual({ ok: true });
  expect(state.phase).toBe("gameOver");
  expect(state.endedEarly).toBe(true);
  expect(state.archives).toHaveLength(1);
  expect(b!.role).toBe("watcher");
  const archives = state.archives;
  expect(command(a!, { name: "game:rematch", data: { gameId, revision: state.previewRevision } })).toEqual({
    ok: false,
    code: "NOT_ENOUGH_PLAYERS",
  });
  expect(state.archives).toBe(archives);
  expect(state.phase).toBe("gameOver");
});

it("publishes a finished game's lobby summary to late joiners and clears it on start", () => {
  const { state, members, rules, machine, drawing, command, start, clock } = setup(2, { rounds: 1 });
  drawing();
  for (let phase = 0; phase < 2; phase++) {
    clock.advance(state.deadlineAt! - clock.now());
    machine.catchUp(clock.now());
  }
  expect(state.phase).toBe("gameOver");
  expect(
    machine.dispatch(members[0]!, { name: "game:lobby", data: { gameId: state.gameId! } }, clock.now()),
  ).toEqual({
    ok: true,
  });
  const late = machine.join("Late", "watcher", "late-token", "late-proof", clock.now()) as Member;
  const snapshot = project(state, late, clock.now(), rules);
  expect(snapshot.gameId).toBeNull();
  expect(snapshot.view).toMatchObject({
    phase: "lobby",
    lastGame: { roundsPlayed: 1, noWinner: true, endedEarly: false },
  });
  expect(state.lastGame?.standings).toHaveLength(2);
  expect(
    command(members[0]!, { name: "game:start", data: { revision: state.previewRevision - 1 } }),
  ).toMatchObject({
    code: "STALE_ROUND",
  });
  expect(state.lastGame).toBeDefined();
  expect(start()).toEqual({ ok: true });
  expect(state.lastGame).toBeUndefined();
});

it("announces the new host when the first member reconnects after a vacant handover", () => {
  const { machine, state, members } = setup();
  const [host, guest] = members as [Member, Member];
  machine.disconnect(host, 0);
  machine.disconnect(guest, 0);
  machine.catchUp(TIMERS.hostHandoverMs);
  expect(state.hostId).toBeUndefined();
  machine.reconnect(guest, "replacement-proof", TIMERS.hostHandoverMs + 1);
  expect(state.hostId).toBe(guest.id);
  expect(
    machine.effects.filter((effect) => effect.kind === "notice" && effect.notice.kind === "host_changed"),
  ).toEqual([
    { kind: "notice", notice: { kind: "host_changed", memberId: guest.id, nickname: guest.nickname } },
  ]);
});

it("changes the start preview revision only when its projected values change", () => {
  const { machine, state, members, command } = setup();
  const before = preview(state);
  const watcher = machine.join("Watcher", "watcher", "token", "proof", 0) as Member;
  machine.disconnect(watcher, 1);
  machine.reconnect(watcher, "replacement-proof", 2);
  expect(command(members[0]!, { name: "room:settings", data: { locked: true } })).toEqual({ ok: true });
  expect(preview(state)).toEqual(before);
  machine.disconnect(members[1]!, 3);
  expect(preview(state)).toMatchObject({ revision: before.revision + 1, connectedPlayers: 1 });
});

it("anchors drawing, results and the next round to the scheduled wake times", () => {
  const { machine, state, start, rules } = setup();
  expect(start()).toEqual({ ok: true });
  const voteDue = state.deadlineAt!;
  machine.catchUp(voteDue + 123);
  const startsAt = voteDue + rules.timers.revealMs;
  expect(state.round!.startsAt).toBe(startsAt);
  const drawingDue = startsAt + rules.timers.drawingMsOverride!;
  expect(state.deadlineAt).toBe(drawingDue);
  const resultsDue = drawingDue + rules.timers.resultsMs;
  machine.catchUp(resultsDue + 789);
  expect(state.phase).toBe("wordVote");
  expect(state.archives[0]?.cutoffAt).toBe(drawingDue);
  expect(state.deadlineAt).toBe(resultsDue + rules.timers.wordVoteMs);
});
