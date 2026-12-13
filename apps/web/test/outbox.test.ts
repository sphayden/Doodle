import { LIMITS } from "@doodle/protocol";
import type { Mutation, Point, RoomSnapshot } from "@doodle/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { Outbox } from "../src/room/outbox";

function drawing() {
  const outbox = new Outbox();
  // The outbox reads only the drawing time, phase, round identity and own seat status.
  outbox.update({
    phase: "drawing",
    roundId: "round",
    startsAt: 0,
    deadlineAt: 60_000,
    view: { phase: "drawing" },
    you: { inRound: true, submitted: false },
  } as RoomSnapshot);
  return outbox;
}

function points(index: number, count = 1, done = false): Extract<Mutation, { kind: "points" }> {
  return {
    kind: "points",
    strokeId: "pen1",
    tool: "pen",
    colorId: "ink",
    sizeId: 0,
    points: Array.from({ length: count }, (_, i): Point => [(index + i) / 1000, 0.5]),
    done,
  };
}

afterEach(() => vi.useRealTimers());

it("coalesces unsent points while a 150 ms ack keeps the first batch in flight", async () => {
  vi.useFakeTimers({ now: 0 });
  const outbox = drawing();
  const send = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { ok: true } as const;
  });
  outbox.bind(send, [], 0);

  for (let i = 0; i < 20; i++) {
    outbox.push(points(i));
    expect(outbox.preview.cursor - outbox.accepted.cursor).toBeLessThanOrEqual(2);
    await vi.advanceTimersByTimeAsync(50);
  }
  outbox.push(points(20, 0, true));
  const drained = outbox.flush();
  await vi.runAllTimersAsync();
  expect(await drained).toBe(true);
  expect(outbox.accepted.strokes[0]?.points).toEqual(points(0, 20).points);
  expect(send.mock.calls.length).toBeLessThan(10);
});

it("keeps an uncertain batch unchanged across resume and respects the batch limit", async () => {
  vi.useFakeTimers({ now: 0 });
  const outbox = drawing();
  const first = points(0);
  const full = points(1, LIMITS.pointsPerBatchMax);
  const last = points(1 + LIMITS.pointsPerBatchMax, 1, true);
  const networkFailure = vi.fn(async () => ({ ok: false, code: "NETWORK" }) as const);
  outbox.bind(networkFailure, [], 0);
  outbox.push(first);
  expect(await outbox.flush()).toBe(false);
  outbox.disconnect();
  outbox.push(full);
  outbox.push(last);
  const send = vi.fn(async () => ({ ok: true }) as const);
  outbox.bind(send, [], 0);
  expect(await outbox.flush()).toBe(true);
  expect(send.mock.calls).toEqual(
    [first, full, last].map((mut, i) => [{ roundId: "round", seq: i + 1, mut }]),
  );
});
