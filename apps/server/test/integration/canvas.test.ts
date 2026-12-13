import { LIMITS, SessionAckSchema } from "@doodle/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { mutate } from "../../src/core/canvas";
import { point } from "../helpers/points";
import { harness } from "../helpers/socket";

let h: Awaited<ReturnType<typeof harness>> | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

it("keeps a drawer blind across view, sync, staged role and resume, then orders baseline, append and clear", async () => {
  const x = (h = await harness({ DOODLE_DRAWING_MS: "30000", DOODLE_SUBMIT_GRACE_MS: "1000" }));
  const host = await x.connect();
  const b = await x.connect();
  const watcher = await x.connect();
  const aSession = await x.create(host);
  const bSession = await x.join(b, aSession.roomCode, "B");
  await x.join(watcher, aSession.roomCode, "Watcher", "watcher");
  await x.until(() => host.snapshot.roster.length).toBe(3);
  const roundId = await x.start(host);
  const canvasIds = [aSession.memberId];
  expect(await watcher.send("canvas:view", { roundId, canvasIds })).toEqual({ ok: true });
  expect(await b.send("canvas:view", { roundId, canvasIds })).toEqual({ ok: true });
  expect(await b.send("canvas:sync", { roundId, canvasIds })).toEqual({ ok: true });
  expect(await b.send("room:role", { role: "watcher" })).toMatchObject({ code: "WRONG_PHASE" });
  expect(await host.send("room:move", { memberId: bSession.memberId })).toEqual({ ok: true });
  await x.draw(host, roundId);
  await x.draw(b, roundId);
  x.clock.advance(x.config.frameInterval);
  await x
    .until(() => watcher.events("canvas:frame").flatMap((frame) => frame.items.map((item) => item.seq)))
    .toEqual([1]);
  expect(watcher.events("canvas:baseline")[0]?.strokes).toEqual([]);
  expect(b.events("canvas:baseline")).toEqual([]);
  expect(b.events("canvas:frame")).toEqual([]);
  const replacement = await x.connect();
  const resumed = await x.resume(replacement, bSession, { takeover: true });
  expect(resumed).toMatchObject({ ok: true, ownCanvas: { throughSeq: 1, strokes: [{ id: "dot1" }] } });
  await replacement.send("canvas:view", { roundId, canvasIds });
  await replacement.send("canvas:sync", { roundId, canvasIds });
  expect(replacement.events("canvas:baseline")).toEqual([]);
  expect((await replacement.send("drawing:submit", { roundId, throughSeq: 1 })).ok).toBe(true);
  await x.until(() => replacement.events("canvas:baseline").at(-1)?.throughSeq).toBe(1);
  await x.draw(host, roundId, 2);
  await host.send("canvas:mut", { roundId, seq: 3, mut: { kind: "clear" } });
  x.clock.advance(x.config.frameInterval);
  await x
    .until(() => replacement.events("canvas:frame").flatMap((frame) => frame.items.map((item) => item.seq)))
    .toEqual([2, 3]);
  expect(replacement.events("canvas:frame").at(-1)?.items.at(-1)?.mut.kind).toBe("clear");
  await replacement.send("canvas:view", { roundId, canvasIds: [] });
  await x.draw(host, roundId, 4);
  x.clock.advance(x.config.frameInterval);
  await replacement.send("canvas:view", { roundId, canvasIds });
  await x.until(() => replacement.events("canvas:baseline").at(-1)?.throughSeq).toBe(4);
  expect(
    replacement
      .events("canvas:baseline")
      .at(-1)
      ?.strokes.map((stroke) => stroke.id),
  ).toEqual(["dot4"]);
});

it("cuts off a later away drawer on the server-held canvas and cancels a silent reconnect", async () => {
  const x = (h = await harness({ DOODLE_DRAWING_MS: "30000" }));
  const a = await x.connect();
  const b = await x.connect();
  const aSession = await x.create(a);
  const bSession = await x.join(b, aSession.roomCode, "B");
  await x.until(() => a.snapshot.roster.length).toBe(2);
  const roundId = await x.start(a);
  await x.draw(a, roundId);
  await x.draw(b, roundId);
  await a.send("drawing:submit", { roundId, throughSeq: 1 });
  b.socket.disconnect();
  await x.until(() => a.snapshot.view.phase === "drawing" && a.snapshot.view.endCheck?.kind).toBe("awayWait");
  x.clock.advance(x.config.timers.silentReconnectMs - 1);
  const recovered = await x.connect();
  expect(await x.resume(recovered, bSession)).toMatchObject({ ok: true, ownCanvas: { throughSeq: 1 } });
  await x.until(() => a.snapshot.view.phase === "drawing" && a.snapshot.view.endCheck).toBeUndefined();
  expect(
    a.events("room:notice").filter((notice) => notice.kind === "away" || notice.kind === "back"),
  ).toEqual([]);
  await x.draw(recovered, roundId, 2);
  recovered.socket.disconnect();
  await x.until(() => a.snapshot.view.phase === "drawing" && a.snapshot.view.endCheck?.kind).toBe("awayWait");
  x.clock.advance(x.config.timers.silentReconnectMs);
  await x
    .until(() => a.snapshot.view.phase === "drawing" && a.snapshot.view.endCheck?.waitingFor)
    .toEqual([bSession.memberId]);
  x.clock.advance(x.config.timers.awayDrawerWaitMs - x.config.timers.silentReconnectMs);
  await x.phase(a, "results");
  await x.until(() => a.events("gallery:entry").some((entry) => entry.strokes.length === 2)).toBe(true);
});

it("takes a hidden live tile out of frames, resync, judging and the gallery", async () => {
  const x = (h = await harness({ DOODLE_DRAWING_MS: "30000" }));
  const a = await x.connect();
  const b = await x.connect();
  const c = await x.connect();
  const watcher = await x.connect();
  const host = await x.create(a);
  const target = await x.join(b, host.roomCode, "B");
  await x.join(c, host.roomCode, "C");
  await x.join(watcher, host.roomCode, "Watcher", "watcher");
  await x.until(() => a.snapshot.roster.length).toBe(4);
  const roundId = await x.start(a);
  await watcher.send("canvas:view", { roundId, canvasIds: [target.memberId] });
  await x.draw(a, roundId);
  await x.draw(b, roundId);
  await x.draw(c, roundId);
  await a.send("drawing:submit", { roundId, throughSeq: 1 });
  await a.send("canvas:view", { roundId, canvasIds: [target.memberId] });
  await x.until(() => a.events("canvas:baseline").at(-1)?.throughSeq).toBe(1);
  expect(await a.send("room:hide", { roundId, target: target.memberId })).toEqual({ ok: true });
  await x.until(() => watcher.events("canvas:hidden").length).toBe(1);
  const before = watcher.events("canvas:baseline").length;
  await watcher.send("canvas:sync", { roundId });
  await x.draw(b, roundId, 2);
  x.clock.advance(x.config.frameInterval);
  expect(watcher.events("canvas:baseline")).toHaveLength(before);
  expect(watcher.events("canvas:frame")).toHaveLength(0);
  x.advance(a.snapshot.deadlineAt!);
  await x.phase(a, "judging");
  const room = x.server.registry.rooms.get(host.roomCode)!;
  expect(room.state.round!.judging?.entries.size).toBe(2);
  await x.until(() => watcher.events("gallery:entry").length).toBe(2);
  expect(watcher.events("gallery:entry").every((entry) => entry.strokes.length === 1)).toBe(true);
});

it("bounds a blocked transport, catches up a paced resync without a later mutation, and cancels on takeover", async () => {
  const x = (h = await harness({ DOODLE_DRAWING_MS: "100000", DOODLE_FRAME_INTERVAL_MS: "100" }));
  const peers = await Promise.all(Array.from({ length: 6 }, () => x.connect()));
  const host = await x.create(peers[0]!);
  const seats = [host];
  for (let i = 1; i < peers.length; i++) {
    seats.push(
      await x.join(peers[i]!, host.roomCode, "P" + i, i === peers.length - 1 ? "watcher" : "player"),
    );
  }
  const watcher = peers.at(-1)!;
  const watcherSession = seats.at(-1)!;
  const canvasIds = seats.slice(0, -1).map((seat) => seat.memberId);
  const room = x.server.registry.rooms.get(host.roomCode)!;
  await x.until(() => peers[0]!.snapshot.roster.length).toBe(peers.length);
  const roundId = await x.start(peers[0]!);
  // Populate more than one transport window using validated wire mutations.
  const count = 28;
  const points = Array.from({ length: 256 }, () => [0.1234, 0.5678, 0.9876] as [number, number, number]);
  for (let seq = 1; seq <= count; seq++) {
    for (const peer of peers.slice(0, -1)) {
      const index = seq - 1;
      expect(
        await peer.send("canvas:mut", {
          roundId,
          seq,
          mut: { ...point("s" + Math.floor(index / 7)), points, done: seq % 7 === 0 },
        }),
      ).toEqual({ ok: true });
    }
    x.clock.advance(230);
  }
  const receiver = [...x.server.io.sockets.sockets.values()].find(
    (s) => s.data.binding?.memberId === watcherSession.memberId,
  )!;
  const transport = receiver.conn.transport;
  await watcher.send("canvas:view", { roundId, canvasIds: [canvasIds[3]!] });
  await x
    .until(() =>
      watcher
        .events("canvas:baseline")
        .some((chunk) => chunk.canvasId === canvasIds[3] && chunk.chunkIndex === chunk.chunkCount - 1),
    )
    .toBe(true);
  // Pause Engine.IO writes rather than relying on the host kernel's TCP buffer size.
  transport.writable = false;
  const syncing = vi.spyOn(room.fanout, "sync");
  const resynced = canvasIds[3]!;
  watcher.socket.emit("canvas:view", {
    roundId,
    canvasIds: [resynced, ...canvasIds.filter((id) => id !== resynced)],
  });
  watcher.socket.emit("canvas:sync", { roundId, canvasIds: [resynced] });
  await x
    .until(() => syncing.mock.calls.some(([, ids]) => ids?.length === 1 && ids[0] === resynced))
    .toBe(true);
  syncing.mockRestore();
  expect(room.fanout.highWater.transport).toBeGreaterThan(400_000);
  await x.draw(peers[3]!, roundId, count + 1);
  transport.writable = true;
  transport.emit("ready");
  await x
    .until(() =>
      watcher
        .events("canvas:frame")
        .flatMap((frame) => frame.items)
        .filter((item) => item.canvasId === canvasIds[3])
        .map((item) => item.seq),
    )
    .toEqual([count + 1]);
  const chunks = watcher.events("canvas:baseline").filter((chunk) => chunk.canvasId === canvasIds[0]);
  const replay = chunks.filter((chunk) => chunk.replayId === chunks[0]?.replayId);
  expect(replay.length).toBeGreaterThan(1);
  expect(replay).toHaveLength(replay[0]!.chunkCount);
  expect(
    replay.reduce(
      (n, chunk) => n + chunk.strokes.reduce((pointCount, stroke) => pointCount + stroke.points.length, 0),
      0,
    ),
  ).toBe(count * 256);
  expect(room.fanout.highWater.transport).toBeLessThanOrEqual(LIMITS.sendBudgetBytes);
  expect(room.fanout.highWater.deferred).toBeLessThanOrEqual(LIMITS.deferredBudgetBytes);
  const replacement = await x.connect();
  expect(await x.resume(replacement, watcherSession, { takeover: true })).toMatchObject({ ok: true });
  await x.until(() => watcher.events("session:replaced").length).toBe(1);
  const before = watcher.events("canvas:frame").length;
  await x.draw(peers[0]!, roundId, count + 1);
  x.clock.advance(x.config.frameInterval);
  expect(watcher.events("canvas:frame")).toHaveLength(before);
});

it("resumes a maximal retained canvas with one baseline chunk of send-budget headroom", async () => {
  const x = (h = await harness());
  const author = await x.connect();
  const a = await x.create(author, "A".repeat(LIMITS.nicknameMax));
  for (let i = 1; i < 16; i++) await x.join(await x.connect(), a.roomCode, `Player${i}`.padEnd(20, "a"));
  await x.until(() => author.snapshot.roster.length).toBe(16);
  await x.start(author);
  const canvas = x.server.registry.rooms.get(a.roomCode)!.state.round!.canvases.get(a.memberId)!;
  for (let i = 0; i < LIMITS.strokesPerDrawingMax; i++) {
    const strokeId = i.toString().padStart(LIMITS.strokeIdMax, "a");
    const points = Array.from(
      { length: LIMITS.pointsPerDrawingMax / LIMITS.strokesPerDrawingMax },
      () => [-0.0499, -0.0499, 0.9999] as [number, number, number],
    );
    expect(mutate(canvas, i + 1, { ...point(strokeId), points })).toEqual({ ok: true });
  }
  const replacement = await x.connect();
  const ack = SessionAckSchema.parse(await x.resume(replacement, a, { bindingProof: a.bindingProof }));
  expect(ack.ownCanvas?.strokes).toHaveLength(LIMITS.strokesPerDrawingMax);
  expect(ack.ownCanvas?.strokes.reduce((total, stroke) => total + stroke.points.length, 0)).toBe(
    LIMITS.pointsPerDrawingMax,
  );
  expect(Buffer.byteLength(JSON.stringify(ack))).toBeLessThan(
    LIMITS.sendBudgetBytes - LIMITS.baselineChunkBytes,
  );
});
