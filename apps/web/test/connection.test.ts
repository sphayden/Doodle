import { TIMERS } from "@doodle/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { bannerState } from "../src/room/connection";
import { getRoom, updateRoom } from "../src/room/roomStore";

afterEach(() => vi.useRealTimers());

it("keeps reconnect and sync silent until five seconds into the same outage", () => {
  const lostAt = 100;
  const threshold = lostAt + TIMERS.silentReconnectMs;
  expect(bannerState("reconnecting", lostAt, threshold - 1)).toBeNull();
  expect(bannerState("syncing", lostAt, threshold - 1)).toBeNull();
  expect(bannerState("reconnecting", lostAt, threshold)).toBe("reconnecting");
  expect(bannerState("syncing", lostAt, threshold)).toBe("syncing");
  expect(bannerState("online", lostAt, threshold)).toBeNull();
});

it("expires a replacement toast four seconds after it was posted", () => {
  vi.useFakeTimers();
  updateRoom({ toast: "Link copied." });
  vi.advanceTimersByTime(3999);
  updateRoom({ toast: "Link copied." });
  vi.advanceTimersByTime(3999);
  expect(getRoom().toast).toBe("Link copied.");
  vi.advanceTimersByTime(1);
  expect(getRoom().toast).toBeNull();
});
