import { TIMERS } from "@doodle/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { bannerState, cardHoldsToast } from "../src/room/connection";
import { getRoom, holdToast, updateRoom } from "../src/room/roomStore";

afterEach(() => {
  holdToast(false);
  updateRoom({ toast: null });
  vi.useRealTimers();
});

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

it("holds a toast posted while the card covers it, then gives it the full four seconds", () => {
  vi.useFakeTimers();
  holdToast(true);
  updateRoom({ toast: "Couldn't submit." });
  vi.advanceTimersByTime(60_000);
  expect(getRoom().toast).toBe("Couldn't submit.");
  holdToast(false);
  vi.advanceTimersByTime(3999);
  expect(getRoom().toast).toBe("Couldn't submit.");
  vi.advanceTimersByTime(1);
  expect(getRoom().toast).toBeNull();
});

it("pauses a running toast when the card appears and restarts its full time when the card goes", () => {
  vi.useFakeTimers();
  updateRoom({ toast: "Couldn't submit." });
  vi.advanceTimersByTime(3000);
  holdToast(true);
  vi.advanceTimersByTime(5000);
  expect(getRoom().toast).toBe("Couldn't submit.");
  holdToast(false);
  vi.advanceTimersByTime(3999);
  expect(getRoom().toast).toBe("Couldn't submit.");
  vi.advanceTimersByTime(1);
  expect(getRoom().toast).toBeNull();
});

it("a replacement toast during the hold still waits for the card", () => {
  vi.useFakeTimers();
  holdToast(true);
  updateRoom({ toast: "First." });
  updateRoom({ toast: "Second." });
  vi.advanceTimersByTime(10_000);
  expect(getRoom().toast).toBe("Second.");
  holdToast(false);
  vi.advanceTimersByTime(4000);
  expect(getRoom().toast).toBeNull();
});

it("releasing the hold with no toast pending starts nothing, and repeat calls are harmless", () => {
  vi.useFakeTimers();
  holdToast(true);
  holdToast(true);
  holdToast(false);
  holdToast(false);
  expect(getRoom().toast).toBeNull();
  updateRoom({ toast: "Link copied." });
  vi.advanceTimersByTime(4000);
  expect(getRoom().toast).toBeNull();
});

it("holds the toast only while the card is visible in a layout that hides the toast", () => {
  const lostAt = 100;
  const silent = lostAt + TIMERS.silentReconnectMs - 1;
  const shown = lostAt + TIMERS.silentReconnectMs;
  // Silent reconnect: lostAt is set but no card yet, so the toast keeps its normal clock.
  expect(cardHoldsToast(bannerState("reconnecting", lostAt, silent), true)).toBe(false);
  expect(cardHoldsToast(bannerState("reconnecting", lostAt, shown), true)).toBe(true);
  expect(cardHoldsToast(bannerState("offline", lostAt, shown), true)).toBe(true);
  expect(cardHoldsToast(bannerState("syncing", lostAt, shown), true)).toBe(true);
  expect(cardHoldsToast(bannerState("online", lostAt, shown), true)).toBe(false);
  // Layouts that still show the toast beside the card keep current behaviour.
  expect(cardHoldsToast(bannerState("offline", lostAt, shown), false)).toBe(false);
});
