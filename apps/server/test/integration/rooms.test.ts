import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join as pathJoin } from "node:path";
import { COMMAND_NAMES, LIMITS, PROTOCOL_VERSION, ROOM_CAP } from "@doodle/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { point } from "../helpers/points";
import { harness } from "../helpers/socket";

let h: Awaited<ReturnType<typeof harness>> | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

describe("Socket.IO room games", () => {
  it.each(["never", "first-attempt", "always"])(
    "plays a two-client mock game (%s), then returns to lobby or rematches",
    async (failure) => {
      const x = (h = await harness({ MOCK_JUDGE_FAIL: failure }));
      const a = await x.connect();
      const b = await x.connect();
      const host = await x.create(a);
      await x.join(b, host.roomCode, "Guest");
      await x.until(() => a.snapshot.roster.length).toBe(2);
      expect(await a.send("room:settings", { rounds: 1, judgeMode: "ai" })).toEqual({ ok: true });
      await x.until(() => a.snapshot.settings.rounds).toBe(1);
      const roundId = await x.start(a);
      const gameId = a.snapshot.gameId!;
      await x.draw(a, roundId);
      await x.draw(b, roundId);
      expect(await a.send("drawing:submit", { roundId, throughSeq: 0 })).toMatchObject({
        code: "OUT_OF_SEQUENCE",
        expected: 1,
      });
      expect((await a.send("drawing:submit", { roundId, throughSeq: 1 })).ok).toBe(true);
      expect((await b.send("drawing:submit", { roundId, throughSeq: 1 })).ok).toBe(true);
      const runtime = x.server.registry.rooms.get(host.roomCode)!;
      expect(runtime.deadlinePending).toBe(true);
      x.advance(runtime.state.round!.endCheck!.endsAt);
      await x.phase(a, "results");
      const result = a.snapshot.view;
      expect(result.phase).toBe("results");
      if (result.phase !== "results") throw new Error("Expected results");
      expect(result.entries.map((entry) => entry.points)).toEqual(failure === "always" ? [0, 0] : [2, 1]);
      if (failure === "always")
        expect(result).toMatchObject({ judgeUnavailable: true, fallbackApplied: "unscored" });
      expect(runtime.state.archives).toHaveLength(1);
      expect(runtime.fanout.flushPending).toBe(false);
      x.advance(a.snapshot.deadlineAt!);
      await x.phase(a, "gameOver");
      expect(runtime.deadlinePending).toBe(false);
      if (failure === "always") {
        expect(await a.send("game:lobby", { gameId })).toEqual({ ok: true });
        await x.phase(a, "lobby");
        expect(a.snapshot.gameId).toBeNull();
        expect(a.snapshot.settings.rounds).toBe(1);
        expect(runtime.state.archives).toEqual([]);
        return;
      }
      const revision = a.snapshot.startPreview!.revision;
      expect(await a.send("game:rematch", { gameId, revision })).toEqual({ ok: true });
      await x.phase(a, "wordVote");
      expect(a.snapshot.gameId).not.toBe(gameId);
      expect(a.snapshot.roundId).not.toBe(roundId);
      expect(runtime.state.archives).toEqual([]);
    },
  );

  it.each([false, true])("uses a four-person anonymous player vote (AI fallback=%s)", async (fallback) => {
    const x = (h = await harness({ MOCK_JUDGE_FAIL: fallback ? "always" : "never" }));
    const a = await x.connect();
    const host = await x.create(a);
    const peers = [a];
    for (const name of ["B", "C", "D"]) {
      const peer = await x.connect();
      await x.join(peer, host.roomCode, name);
      peers.push(peer);
    }
    await x.until(() => a.snapshot.roster.length).toBe(4);
    await a.send("room:settings", { judgeMode: fallback ? "ai" : "players", relaxedTimers: true, rounds: 1 });
    await x.until(() => a.snapshot.settings.relaxedTimers).toBe(true);
    const roundId = await x.start(a);
    expect(a.snapshot.deadlineAt! - a.snapshot.startsAt!).toBe(x.config.timers.drawingMsOverride! * 1.5);
    for (const peer of peers) await x.draw(peer, roundId);
    x.advance(a.snapshot.deadlineAt!);
    const ballot = async (i: number) => {
      const peer = peers[i]!;
      await x
        .until(() => peer.snapshot.view.phase === "judging" && peer.snapshot.view.effectiveMode)
        .toBe("players");
      const view = peer.snapshot.view;
      if (view.phase !== "judging") throw new Error("Expected vote");
      expect(view).toMatchObject({ runnerUp: true, eligibleCount: 4 });
      if (fallback) expect(view).toMatchObject({ aiStatus: "fallback", fallbackApplied: "players_vote" });
      expect(JSON.stringify(view)).not.toContain(peer.snapshot.you.memberId);
      expect(peer.snapshot.deadlineAt! - x.clock.now()).toBe(x.config.timers.voteBaseMs * 1.5);
      const own = view.ownEntryId!;
      const [first, second] = view.entryIds.filter((id) => id !== own);
      expect(await peer.send("judge:vote", { roundId, first: own })).toMatchObject({ code: "INVALID_VOTE" });
      expect(await peer.send("judge:vote", { roundId, first: first!, second: first! })).toMatchObject({
        code: "INVALID_VOTE",
      });
      expect(await peer.send("judge:vote", { roundId, first: first!, second })).toEqual({ ok: true });
      expect(await peer.send("judge:vote", { roundId, first: first! })).toMatchObject({
        code: "INVALID_VOTE",
      });
    };
    for (let i = 0; i < peers.length; i++) await ballot(i);
    await x.until(() => a.snapshot.deadlineAt).toBe(x.clock.now() + x.config.timers.voteCloseBeatMs);
    x.advance(a.snapshot.deadlineAt!);
    await x.phase(a, "results");
    const view = a.snapshot.view;
    expect(view.phase === "results" && view.entries.reduce((sum, entry) => sum + entry.points, 0)).toBe(12);
  });

  it("reopens a ballot on a first-pick hide, retains the first on a second-pick kick, and persists result blur", async () => {
    const x = (h = await harness());
    const a = await x.connect();
    const host = await x.create(a);
    await a.send("room:settings", { rounds: 1 });
    const peers = [a];
    const members = [host];
    for (const name of ["B", "C", "D", "E"]) {
      const peer = await x.connect();
      members.push(await x.join(peer, host.roomCode, name));
      peers.push(peer);
    }
    await x.until(() => a.snapshot.roster.length).toBe(5);
    const roundId = await x.start(a);
    for (const peer of peers) await x.draw(peer, roundId);
    x.advance(a.snapshot.deadlineAt!);
    await Promise.all(peers.map((peer) => x.phase(peer, "judging")));
    const ids = peers.map((peer) =>
      peer.snapshot.view.phase === "judging" ? peer.snapshot.view.ownEntryId! : "",
    );
    expect(await a.send("judge:vote", { roundId, first: ids[1]!, second: ids[2] })).toEqual({ ok: true });
    expect(await peers[4]!.send("judge:vote", { roundId, first: ids[3]!, second: ids[2] })).toEqual({
      ok: true,
    });
    expect(await a.send("room:kick", { memberId: members[2]!.memberId })).toEqual({ ok: true });
    await x
      .until(() => a.snapshot.view.phase === "judging" && a.snapshot.view.yourBallot)
      .toEqual({ status: "cast", first: ids[1] });
    expect(await a.send("room:hide", { roundId, target: ids[1]! })).toEqual({ ok: true });
    await x
      .until(() => a.snapshot.view.phase === "judging" && a.snapshot.view.yourBallot.status)
      .toBe("reopened");
    expect(await a.send("judge:vote", { roundId, first: ids[3]! })).toEqual({ ok: true });
    x.advance(a.snapshot.deadlineAt!);
    await x.phase(a, "results");
    const result = a.snapshot.view;
    const gameId = a.snapshot.gameId!;
    expect(
      result.phase === "results" && result.entries.find((entry) => entry.entryId === ids[3])?.points,
    ).toBe(4);
    expect(await a.send("room:hide", { roundId, target: ids[3]! })).toEqual({ ok: true });
    x.advance(a.snapshot.deadlineAt!);
    await x.phase(a, "gameOver");
    const later = await x.connect();
    await x.join(later, host.roomCode, "Later", "watcher");
    expect(await later.send("gallery:get", { gameId, roundNumber: 1 })).toEqual({ ok: true });
    await x
      .until(() => later.events("gallery:entry").find((entry) => entry.entryId === ids[3])?.blurred)
      .toBe(true);
    expect(later.events("gallery:entry").map((entry) => entry.entryId)).not.toContain(ids[1]);
    expect(await x.resume(await x.connect(), members[2]!)).toMatchObject({ code: "INVALID_TOKEN" });
  });
});

describe("session and input boundaries", () => {
  it("counts all held and watching seats, allows resumes into locked full rooms and rotates binding proofs", async () => {
    const x = (h = await harness());
    const a = await x.connect();
    const host = await x.create(a);
    const b = await x.connect();
    const guest = await x.join(b, host.roomCode, "Host", "watcher");
    expect(guest.nickname).toBe("Host 2");
    for (let i = 2; i < ROOM_CAP; i++) await x.join(await x.connect(), host.roomCode, "Guest " + i);
    b.socket.disconnect();
    await x.until(() => a.snapshot.roster.find((m) => m.memberId === guest.memberId)?.connected).toBe(false);
    const newcomer = await x.connect();
    expect(
      await newcomer.send("room:join", {
        v: PROTOCOL_VERSION,
        roomCode: host.roomCode,
        nickname: "Excluded",
      }),
    ).toMatchObject({ code: "ROOM_FULL" });
    expect(await a.send("room:settings", { locked: true })).toEqual({ ok: true });
    const previous = await x.resume(newcomer, guest);
    if (!previous.ok) throw new Error(previous.code);
    const another = await x.connect();
    expect(await x.resume(another, { ...previous, resumeToken: "x".repeat(16) })).toMatchObject({
      code: "INVALID_TOKEN",
    });
    expect(await x.resume(another, previous, { bindingProof: "x".repeat(16) })).toMatchObject({
      code: "SEAT_IN_USE",
    });
    expect(await x.resume(another, previous, { bindingProof: guest.bindingProof })).toMatchObject({
      code: "SEAT_IN_USE",
    });
    const replacement = await x.resume(another, previous, { bindingProof: previous.bindingProof });
    expect(replacement).toMatchObject({ ok: true, memberId: guest.memberId });
    expect(newcomer.events("session:replaced")).toHaveLength(0);
    newcomer.socket.disconnect();
    await x.until(() => a.snapshot.roster.find((m) => m.memberId === guest.memberId)?.connected).toBe(true);
    const takeover = await x.connect();
    expect(await x.resume(takeover, previous, { takeover: true })).toMatchObject({
      ok: true,
      memberId: guest.memberId,
    });
    await x.until(() => another.events("session:replaced").length).toBe(1);
    expect(await another.send("room:role", { role: "player" })).toMatchObject({ code: "NOT_IN_ROOM" });
    expect(await a.send("room:kick", { memberId: guest.memberId })).toEqual({ ok: true });
    expect(await x.resume(await x.connect(), guest)).toMatchObject({ code: "INVALID_TOKEN" });
    expect(
      await another.send("room:join", { v: PROTOCOL_VERSION, roomCode: host.roomCode, nickname: "Excluded" }),
    ).toMatchObject({ code: "ROOM_LOCKED" });
  });

  it("rejects cross-room injection, stale sockets and weighted stroke floods without interrupting the rightful drawer", async () => {
    const x = (h = await harness());
    const a = await x.connect();
    const b = await x.connect();
    const c = await x.connect();
    const guest = await x.connect();
    const host = await x.create(a);
    await x.join(b, host.roomCode, "B");
    await x.create(c, "Other room");
    await x.until(() => a.snapshot.roster.length).toBe(2);
    const roundId = await x.start(a);
    const data = { roundId, seq: 1, mut: point() };
    expect(await c.send("canvas:mut", data)).toMatchObject({ code: "STALE_ROUND" });
    expect(await guest.send("canvas:mut", data)).toMatchObject({ code: "NOT_IN_ROOM" });
    const flood = {
      ...data,
      mut: { ...point(), points: Array.from({ length: 256 }, () => [0.5, 0.5] as [number, number]) },
    };
    for (let i = 0; i < 8; i++) expect((await a.send("canvas:mut", flood)).ok).toBe(true);
    expect(await a.send("canvas:mut", flood)).toMatchObject({ code: "RATE_LIMITED" });
    await x.draw(b, roundId);
  });

  it("rejects room creation from a client on the previous protocol version", async () => {
    const x = (h = await harness());
    const client = await x.connect();
    expect(await client.send("room:create", { v: PROTOCOL_VERSION - 1, nickname: "Stale" })).toEqual({
      ok: false,
      code: "VERSION_MISMATCH",
    });
    expect(x.server.registry.rooms.size).toBe(0);
  });

  it("lets ten clients from one IP peek and join after five creations fill the create bucket", async () => {
    const x = (h = await harness());
    const owner = await x.connect();
    const { roomCode } = await x.create(owner);
    for (let i = 1; i < 5; i++) await x.create(await x.connect());

    const clients = await Promise.all(Array.from({ length: 10 }, () => x.connect()));
    expect(await clients[0]!.send("room:create", { v: PROTOCOL_VERSION, nickname: "Again" })).toEqual({
      ok: false,
      code: "RATE_LIMITED",
    });
    for (const [i, client] of clients.entries()) {
      for (let preview = 0; preview < 6; preview++) {
        expect(await client.send("room:peek", { roomCode })).toMatchObject({ ok: true, exists: true });
      }
      await x.join(client, roomCode, `Guest${i}`);
    }
    await x.until(() => owner.snapshot.roster.length).toBe(11);
    expect(await owner.send("room:peek", { roomCode })).toEqual({ ok: false, code: "RATE_LIMITED" });
    x.advance(1000);
    expect(await owner.send("room:peek", { roomCode })).toMatchObject({ ok: true, exists: true });
  });

  it("blocks code lookups after ten misses from an IPv6 /64 and refills after 30 seconds", async () => {
    const x = (h = await harness({ TRUST_PROXY: "1" }));
    const peer = await x.connect({ "X-Forwarded-For": "2001:db8:1:2::1" });
    const sameSubnet = await x.connect({ "X-Forwarded-For": "2001:db8:1:2::2" });
    const otherSubnet = await x.connect({ "X-Forwarded-For": "2001:db8:1:3::1" });
    const host = await x.create(await x.connect());
    const unknown = host.roomCode === "ABCD" ? "ABCE" : "ABCD";
    const joining = { v: PROTOCOL_VERSION, nickname: "Guest" };

    // Resume never reveals whether a code exists, so it spends no misses.
    expect(await x.resume(peer, { ...host, roomCode: unknown })).toMatchObject({ code: "INVALID_TOKEN" });
    expect(await x.resume(peer, { ...host, roomCode: "?" })).toMatchObject({ code: "INVALID_PAYLOAD" });
    for (let i = 0; i < 7; i++) {
      expect(await peer.send("room:peek", { roomCode: unknown })).toMatchObject({ ok: true, exists: false });
    }
    expect(await peer.send("room:join", { ...joining, roomCode: unknown })).toMatchObject({
      code: "ROOM_NOT_FOUND",
    });
    expect(await peer.raw("room:peek", { roomCode: "?" })).toMatchObject({ code: "INVALID_PAYLOAD" });
    expect(await peer.raw("room:join", { ...joining, roomCode: "?" })).toMatchObject({
      code: "INVALID_PAYLOAD",
    });

    const valid = { roomCode: host.roomCode };
    expect(await sameSubnet.send("room:peek", valid)).toMatchObject({ code: "RATE_LIMITED" });
    expect(await sameSubnet.send("room:join", { ...joining, ...valid })).toMatchObject({
      code: "RATE_LIMITED",
    });
    expect(await x.resume(sameSubnet, host, { takeover: true })).toMatchObject({ ok: true });
    expect(await otherSubnet.send("room:peek", valid)).toMatchObject({ ok: true, exists: true });

    x.advance(29_999);
    expect(await sameSubnet.send("room:peek", valid)).toMatchObject({ code: "RATE_LIMITED" });
    x.advance(30_000);
    expect(await sameSubnet.send("room:peek", valid)).toMatchObject({ ok: true, exists: true });
    expect(await sameSubnet.send("room:peek", { roomCode: unknown })).toMatchObject({ exists: false });
    expect(await sameSubnet.send("room:peek", valid)).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("uses the configured proxy hop without accepting malformed or short chains as rate-limit keys", async () => {
    const x = (h = await harness({ TRUST_PROXY: "2" }));
    const peek = { roomCode: "?" };
    const direct = await x.connect();
    for (let i = 0; i < 10; i++) {
      expect(await direct.send("room:peek", peek)).toMatchObject({ code: "INVALID_PAYLOAD" });
    }

    for (const forwarded of ["192.0.2.1", "garbage, 192.0.2.2", "192.0.2.1, , 192.0.2.2"]) {
      const peer = await x.connect({ "X-Forwarded-For": forwarded });
      expect(await peer.send("room:peek", peek)).toMatchObject({ code: "RATE_LIMITED" });
    }
    const proxied = await x.connect({ "X-Forwarded-For": "192.0.2.1, 192.0.2.2" });
    expect(await proxied.send("room:peek", peek)).toMatchObject({ code: "INVALID_PAYLOAD" });
  });

  it("continues enforcing the transport budget after a socket leaves its room", async () => {
    const x = (h = await harness());
    const peer = await x.connect();
    await x.create(peer);
    const receiver = x.server.io.sockets.sockets.get(peer.socket.id!)!;
    expect(await peer.send("room:leave", {})).toEqual({ ok: true });
    expect(receiver.data.binding).toBeUndefined();

    receiver.conn.transport.writable = false;
    receiver.conn.send("x".repeat(LIMITS.sendBudgetBytes));
    await x.until(() => peer.socket.connected).toBe(false);
    expect((await fetch(x.url + "/healthz")).ok).toBe(true);
  });

  it("handles malformed payloads for every command, raw garbage, and oversize frames", async () => {
    const x = (h = await harness());
    const peer = await x.connect();
    for (const name of COMMAND_NAMES) {
      x.clock.advance(12_000);
      for (const input of [undefined, null, 5, "bad", [], JSON.parse('{"__proto__":{"x":1}}')]) {
        x.clock.advance(30_000); // refills one create and one miss token
        expect(await peer.raw(name, input)).toMatchObject({ code: "INVALID_PAYLOAD" });
      }
      expect(await peer.raw(name, {}, {})).toMatchObject({ code: "INVALID_PAYLOAD" });
    }
    expect(await peer.raw("unrecognized:event", {})).toMatchObject({ code: "INVALID_PAYLOAD" });
    peer.socket.emit("room:role", { role: "player" });
    await x.until(() => peer.events("server:error").at(-1)?.code).toBe("NOT_IN_ROOM");
    for (const data of ["not an engine packet", "4" + "x".repeat(LIMITS.maxPayloadBytes + 1)]) {
      const raw = new WebSocket(x.url.replace("http:", "ws:") + "/socket.io/?EIO=4&transport=websocket");
      await new Promise<void>((resolve, reject) => {
        raw.onmessage = () => raw.send(data);
        raw.onclose = () => resolve();
        raw.onerror = reject;
      });
    }
    x.clock.advance(60_000);
    expect((await x.create(peer)).ok).toBe(true);
    const health = await fetch(x.url + "/healthz");
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, rooms: 1 });
  });

  it("serves a narrow SPA fallback and revalidates HTML", async () => {
    const path = await mkdtemp(pathJoin(import.meta.dirname, ".static-"));
    try {
      await writeFile(pathJoin(path, "index.html"), "<!doctype html><title>Doodle</title>");
      await mkdir(pathJoin(path, "assets"));
      await writeFile(pathJoin(path, "assets", "client-B8Js73Ua.js"), "export {};");
      const x = (h = await harness({ WEB_DIST: path }));
      const deepLink = await fetch(x.url + "/r/ABCD");
      expect(deepLink.status).toBe(200);
      expect(deepLink.headers.get("cache-control")).toBe("no-cache");
      expect(await deepLink.text()).toContain("<title>Doodle</title>");
      const asset = await fetch(x.url + "/assets/client-B8Js73Ua.js");
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect((await fetch(x.url + "/r/0000")).status).toBe(404);
      expect((await fetch(x.url + "/missing.js")).status).toBe(404);
    } finally {
      await rm(path, { recursive: true });
    }
  });
});

it("closes only the room whose timer job throws and rejects queued commands", async () => {
  const x = (h = await harness());
  const a = await x.connect();
  const b = await x.connect();
  const survivor = await x.connect();
  const host = await x.create(a);
  await x.join(b, host.roomCode, "Guest");
  const other = await x.create(survivor, "Other room");
  const room = x.server.registry.rooms.get(host.roomCode)!;
  const socket = x.server.io.sockets.sockets.get(a.socket.id!)!;
  const ack = vi.fn();
  await x.until(() => a.snapshot.roster.length).toBe(2);
  expect(await a.send("game:start", { revision: a.snapshot.startPreview!.revision })).toEqual({ ok: true });
  await x.phase(a, "wordVote");

  vi.spyOn(room.machine, "catchUp").mockImplementationOnce(() => {
    room.dispatch(socket, { name: "room:leave", data: {} }, ack);
    throw new Error("timer transition failed");
  });
  expect(() => x.advance(a.snapshot.deadlineAt!)).not.toThrow();
  expect(ack).toHaveBeenCalledExactlyOnceWith({ ok: false, code: "INTERNAL" });
  await x.until(() => a.events("room:closed")).toEqual([{ roomCode: host.roomCode }]);
  await x.until(() => b.events("room:closed")).toEqual([{ roomCode: host.roomCode }]);
  expect(x.server.registry.rooms.has(host.roomCode)).toBe(false);
  expect(room.deadlinePending).toBe(false);
  expect(socket.data.binding).toBeUndefined();
  expect(await survivor.send("room:peek", { roomCode: other.roomCode })).toMatchObject({ exists: true });
});

it("hands over on the room's only wake, expires seats, and disposes the empty room", async () => {
  const x = (h = await harness({
    DOODLE_HOST_HANDOVER_MS: "300",
    DOODLE_SEAT_HOLD_MS: "1000",
    DOODLE_EMPTY_ROOM_MS: "1500",
  }));
  const a = await x.connect();
  const b = await x.connect();
  const host = await x.create(a);
  const guest = await x.join(b, host.roomCode, "Guest");
  const room = x.server.registry.rooms.get(host.roomCode)!;
  expect(room.deadlinePending).toBe(false);
  expect(x.clock.pending).toBe(0);
  expect(a.events("room:notice").filter(({ kind }) => kind === "host_changed")).toEqual([]);
  a.socket.disconnect();
  await x.until(() => room.deadlinePending).toBe(true);
  expect(x.clock.pending).toBe(1);
  x.clock.advance(300);
  await x.until(() => b.snapshot.hostId).toBe(guest.memberId);
  await x
    .until(() => b.events("room:notice").filter(({ kind }) => kind === "host_changed"))
    .toEqual([{ kind: "host_changed", memberId: guest.memberId, nickname: "Guest" }]);
  expect(x.clock.pending).toBe(1);
  x.clock.advance(700);
  await x.until(() => b.snapshot.roster.length).toBe(1);
  expect(room.deadlinePending).toBe(false);
  expect(await x.resume(await x.connect(), host)).toMatchObject({ code: "INVALID_TOKEN" });
  b.socket.disconnect();
  await x.until(() => room.state.emptySince).toBe(x.clock.now());
  expect(x.clock.pending).toBe(1);
  x.clock.advance(1500);
  expect(x.server.registry.rooms.has(host.roomCode)).toBe(false);
  expect(x.clock.pending).toBe(0);
  expect(room.deadlinePending).toBe(false);
});

it("advances a hanging AI provider through both room-owned timeouts", async () => {
  const x = (h = await harness({ MOCK_JUDGE_FAIL: "hang" }));
  const a = await x.connect();
  const b = await x.connect();
  const host = await x.create(a);
  await x.join(b, host.roomCode, "Guest");
  await x.until(() => a.snapshot.roster.length).toBe(2);
  const roundId = await x.start(a);
  await x.draw(a, roundId);
  await x.draw(b, roundId);
  x.advance(a.snapshot.deadlineAt!);
  await x.phase(a, "judging");
  const startedAt = x.clock.now();
  expect(a.snapshot.deadlineAt).toBe(startedAt + x.config.timers.judgeAttemptMs);
  x.advance(a.snapshot.deadlineAt!);
  await x.until(() => a.snapshot.view.phase === "judging" && a.snapshot.view.aiStatus).toBe("retrying");
  expect(a.snapshot.deadlineAt).toBe(startedAt + x.config.timers.judgeTotalMs);
  x.advance(a.snapshot.deadlineAt!);
  await x.phase(a, "results");
  expect(a.snapshot.view).toMatchObject({ unscoredReason: "judge_unavailable", fallbackApplied: "unscored" });
  expect(x.server.registry.rooms.get(host.roomCode)?.state.archives).toHaveLength(1);
});
