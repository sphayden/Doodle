import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { roomSnapshot } from "./snapshot";
import { getRoom, updateRoom } from "../src/room/roomStore";
import { initRoomClient, retry } from "../src/room/socket";
import { clearCredentials, lastRoomCode, loadCredentials, saveProof, saveSession } from "../src/room/session";

const socketFactory = vi.hoisted(() => vi.fn());
vi.mock("socket.io-client", () => ({ io: socketFactory }));

function storage(entries: [string, string][] = []) {
  const contents = new Map(entries);
  return {
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => contents.set(key, value),
    removeItem: (key: string) => contents.delete(key),
    entries: () => [...contents],
  };
}

function browser() {
  const tab = Object.assign(new EventTarget(), { localStorage: storage(), sessionStorage: storage() });
  vi.stubGlobal("window", tab);
  vi.stubGlobal("location", { pathname: "/r/ABCD" });
  return tab;
}

afterEach(() => vi.unstubAllGlobals());

it("consumes the proof once and leaves a cloned tab with only the token", () => {
  const tab = browser();
  saveSession("ABCD", "Ada", "token");
  saveProof("ABCD", "proof");
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: "proof" });

  const original = tab.sessionStorage;
  tab.sessionStorage = storage(original.entries());
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: null });
  tab.sessionStorage = original;
  saveProof("ABCD", "new-proof");
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: "new-proof" });
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: null });
});

it("requires a token in this tab for Rejoin and clears it on leaving", () => {
  const tab = browser();
  saveSession("ABCD", "Ada", "token");
  expect(lastRoomCode()).toBe("ABCD");
  const original = tab.sessionStorage;
  tab.sessionStorage = storage();
  expect(lastRoomCode()).toBeNull();
  saveSession("EFGH", "Bo", "other-token");
  tab.sessionStorage = original;
  expect(lastRoomCode()).toBe("ABCD");
  clearCredentials("ABCD");
  expect(lastRoomCode()).toBeNull();
  expect(tab.sessionStorage.getItem("doodle:lastRoomCode")).toBeNull();
  expect(tab.localStorage.getItem("doodle:lastRoomCode")).toBe("EFGH");
});

it("asks a clone to take over and sends takeover only on explicit retry", async () => {
  const tab = browser();
  saveSession("ABCD", "Ada", "token");
  const ack = vi.fn().mockResolvedValueOnce({ ok: false, code: "SEAT_IN_USE" }).mockResolvedValueOnce({
    ok: true,
    roomCode: "ABCD",
    memberId: "me",
    nickname: "Ada",
    resumeToken: "token",
    bindingProof: "rotated-proof",
    snapshot: roomSnapshot,
  });
  class FakeSocket extends EventEmitter {
    connected = false;
    io = new EventEmitter();
    timeout = () => this;
    emitWithAck = ack;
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
  const client = new FakeSocket();
  socketFactory.mockReturnValue(client);

  initRoomClient();
  await vi.waitFor(() => expect(getRoom().exit).toBe("takeover"));
  expect(ack.mock.calls[0]?.[1]).toEqual({
    v: expect.any(Number),
    roomCode: "ABCD",
    resumeToken: "token",
    takeover: false,
  });

  retry(true);
  await vi.waitFor(() => expect(getRoom().session?.memberId).toBe("me"));
  expect(ack.mock.calls[1]?.[1]).toMatchObject({ takeover: true });
  expect(ack.mock.calls[1]?.[1]).not.toHaveProperty("bindingProof");
  const lastGame = { standings: [], roundsPlayed: 1, endedEarly: false, noWinner: true };
  client.emit("room:snapshot", { ...roomSnapshot, view: { phase: "lobby", lastGame } });
  expect(getRoom().lastGame).toEqual(lastGame);
  client.emit("room:notice", { kind: "host_changed", nickname: "Bo", memberId: "other" });
  expect(getRoom().toast).toBe("Bo is now the host.");
  client.emit("room:snapshot", {
    ...roomSnapshot,
    phase: "wordVote",
    view: {
      phase: "wordVote",
      eligibleCount: 2,
      votedDots: [false, false],
      options: ["Apple", "Pear", "Melon", "Kiwi"],
    },
  });
  expect(getRoom().lastGame).toBeNull();
  expect(tab.sessionStorage.getItem("doodle:proof:ABCD")).toBeNull();
  tab.dispatchEvent(new Event("pagehide"));
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: "rotated-proof" });
  updateRoom({ toast: null });
  client.emit("session:replaced", { roomCode: "ABCD" });
  expect(getRoom().exit).toBe("otherTab");
  expect(loadCredentials("ABCD")).toEqual({ token: "token", proof: null });
});
