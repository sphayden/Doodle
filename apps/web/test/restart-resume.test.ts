import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";

const socketFactory = vi.hoisted(() => vi.fn());
vi.mock("socket.io-client", () => ({ io: socketFactory }));

function storage(entries: [string, string][] = []) {
  const contents = new Map(entries);
  return {
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => contents.set(key, value),
    removeItem: (key: string) => contents.delete(key),
  };
}

class FakeSocket extends EventEmitter {
  connected = false;
  io = new EventEmitter();
  timeout = () => this;
  emitWithAck = vi.fn();
  connect() {
    this.connected = true;
    this.emit("connect");
  }
  disconnect() {
    this.connected = false;
    this.emit("disconnect", "io client disconnect");
  }
  override off(event: string, listener?: (...args: unknown[]) => void) {
    return listener ? super.off(event, listener) : this.removeAllListeners(event);
  }
}

async function openTab(token: string | null) {
  // Fresh module state per test: the room client only initialises once.
  vi.resetModules();
  const { getRoom } = await import("../src/room/roomStore");
  const { initRoomClient } = await import("../src/room/socket");
  const { saveSession } = await import("../src/room/session");
  const tab = Object.assign(new EventTarget(), { localStorage: storage(), sessionStorage: storage() });
  vi.stubGlobal("window", tab);
  vi.stubGlobal("location", { pathname: "/r/ABCD" });
  if (token) saveSession("ABCD", "Ada", token);
  const client = new FakeSocket();
  socketFactory.mockReturnValue(client);
  return { tab, client, getRoom, initRoomClient };
}

afterEach(() => vi.unstubAllGlobals());

it("shows 'that game ended' after a failed resume without peeking the dead code", async () => {
  const { tab, client, getRoom, initRoomClient } = await openTab("stale-token");
  client.emitWithAck.mockResolvedValue({ ok: false, code: "INVALID_TOKEN" });
  initRoomClient();
  await vi.waitFor(() => expect(getRoom().exit).toBe("ended"));
  const events = client.emitWithAck.mock.calls.map((call) => call[0]);
  expect(events).toEqual(["session:resume"]);
  expect(events).not.toContain("room:peek");
  expect(getRoom().connection).toBe("idle");
  expect(getRoom().toast).toBeNull();
  expect(tab.sessionStorage.getItem("doodle:token:ABCD")).toBeNull();
});

it("still peeks a room link opened without a stored session", async () => {
  const { client, getRoom, initRoomClient } = await openTab(null);
  client.emitWithAck.mockResolvedValue({
    ok: true,
    exists: true,
    full: false,
    locked: false,
    phase: "lobby",
  });
  initRoomClient();
  await vi.waitFor(() => expect(getRoom().connection).toBe("online"));
  expect(client.emitWithAck.mock.calls.map((call) => call[0])).toEqual(["room:peek"]);
  expect(getRoom().exit).toBeNull();
});

it("shows 'that game ended' when a connected tab reconnects after the server restarts", async () => {
  const { tab, client, getRoom, initRoomClient } = await openTab("token");
  const { roomSnapshot } = await import("./snapshot");
  client.emitWithAck
    .mockResolvedValueOnce({
      ok: true,
      roomCode: "ABCD",
      memberId: "me",
      nickname: "Ada",
      resumeToken: "token",
      bindingProof: "proof",
      snapshot: roomSnapshot,
    })
    .mockResolvedValue({ ok: false, code: "INVALID_TOKEN" });
  initRoomClient();
  await vi.waitFor(() => expect(getRoom().session?.memberId).toBe("me"));

  client.disconnect();
  client.connect();
  await vi.waitFor(() => expect(getRoom().exit).toBe("ended"));
  expect(client.emitWithAck.mock.calls.map((call) => call[0])).toEqual(["session:resume", "session:resume"]);
  expect(getRoom().connection).toBe("idle");
  expect(getRoom().session).toBeNull();
  expect(tab.sessionStorage.getItem("doodle:token:ABCD")).toBeNull();
});

it("still shows 'Room closed' when the server closes the room", async () => {
  const { client, getRoom, initRoomClient } = await openTab("token");
  const { roomSnapshot } = await import("./snapshot");
  client.emitWithAck.mockResolvedValueOnce({
    ok: true,
    roomCode: "ABCD",
    memberId: "me",
    nickname: "Ada",
    resumeToken: "token",
    bindingProof: "proof",
    snapshot: roomSnapshot,
  });
  initRoomClient();
  await vi.waitFor(() => expect(getRoom().session?.memberId).toBe("me"));
  client.emit("room:closed", { roomCode: "ABCD" });
  expect(getRoom().exit).toBe("closed");
});

it("keeps a held notice through reconnect and shows it for four seconds after release", async () => {
  const { client, getRoom, initRoomClient } = await openTab("token");
  const { holdToast } = await import("../src/room/roomStore");
  const { roomSnapshot } = await import("./snapshot");
  client.emitWithAck.mockResolvedValue({
    ok: true,
    roomCode: "ABCD",
    memberId: "me",
    nickname: "Ada",
    resumeToken: "token",
    bindingProof: "proof",
    snapshot: roomSnapshot,
  });
  initRoomClient();
  await vi.waitFor(() => expect(getRoom().connection).toBe("online"));

  vi.useFakeTimers();
  try {
    client.emit("room:notice", { kind: "host_changed", nickname: "Ada" });
    client.disconnect();
    holdToast(true);
    vi.advanceTimersByTime(6000);
    expect(getRoom().toast).toBe("Ada is now the host.");
    client.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.emitWithAck.mock.calls.map((call) => call[0])).toEqual([
      "session:resume",
      "session:resume",
    ]);
    expect(getRoom().connection).toBe("online");
    expect(getRoom().toast).toBe("Ada is now the host.");

    holdToast(false);
    vi.advanceTimersByTime(3999);
    expect(getRoom().toast).toBe("Ada is now the host.");
    vi.advanceTimersByTime(1);
    expect(getRoom().toast).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
