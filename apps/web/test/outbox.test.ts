import { afterEach, expect, it, vi } from "vitest";
import { LIMITS } from "@doodle/protocol";
import type { Mutation, RoomSnapshot } from "@doodle/protocol";
import { Outbox } from "../src/room/outbox";

const points = (x: number, done = false): Mutation => ({
  kind: "points",
  strokeId: "stroke",
  tool: "pen",
  colorId: "ink",
  sizeId: 0,
  points: [[x, 0.5]],
  done,
});

function drawing(deadlineAt = Date.now() + 10_000) {
  return {
    phase: "drawing",
    roundId: "round",
    startsAt: Date.now(),
    deadlineAt,
    view: { phase: "drawing" },
    you: { inRound: true, submitted: false },
  } as RoomSnapshot;
}

afterEach(() => vi.useRealTimers());

it("keeps up with 50 ms capture on a 150 ms link and drains before submit", async () => {
  vi.useFakeTimers();
  const outbox = new Outbox();
  outbox.update(drawing());
  let count = 0;
  const send = vi.fn<Parameters<Outbox["bind"]>[0]>(async ({ mut }) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (mut.kind === "points") count += mut.points.length;
    return { ok: true };
  });
  outbox.bind(send, [], 0);
  for (let index = 0; index < 80; index++) {
    outbox.push(points(index / 100));
    await vi.advanceTimersByTimeAsync(50);
    expect(index + 1 - count).toBeLessThanOrEqual(6);
  }
  outbox.push(points(0.8, true));
  const ready = outbox.flush();
  await vi.runAllTimersAsync();
  expect(await ready).toBe(true);
  expect(outbox.accepted.strokes[0]?.points).toHaveLength(81);

  expect(send.mock.calls.at(-1)?.[0].mut).toMatchObject({ done: true });
});

it("resumes after an uncertain ack, replaying only above the authoritative cursor", async () => {
  const outbox = new Outbox();
  outbox.update(drawing());
  outbox.onFailure = vi.fn();
  const uncertain = vi.fn<Parameters<Outbox["bind"]>[0]>().mockResolvedValue({ ok: false, code: "NETWORK" });
  outbox.bind(uncertain, [], 0);
  outbox.push(points(0.1));
  outbox.push(points(0.2, true));
  expect(await outbox.flush()).toBe(false);
  expect(outbox.onFailure).toHaveBeenCalledWith("NETWORK");

  const resume = vi.fn<Parameters<Outbox["bind"]>[0]>().mockResolvedValue({ ok: true });
  outbox.bind(resume, [{ id: "stroke", tool: "pen", color: "ink", size: 0, points: [[0.1, 0.5]] }], 1);
  expect(await outbox.flush()).toBe(true);
  expect(resume).toHaveBeenCalledExactlyOnceWith({ roundId: "round", seq: 2, mut: points(0.2, true) });
});

it("discards unsent drafts when resuming after cutoff", async () => {
  vi.useFakeTimers();
  const outbox = new Outbox();
  outbox.update(drawing(Date.now() + 100));
  outbox.push(points(0.1));
  await vi.advanceTimersByTimeAsync(100);
  const send = vi.fn<Parameters<Outbox["bind"]>[0]>();
  outbox.bind(send, [], 0);
  expect(outbox.preview.strokes).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

it("merges only queued updates for the same stroke when the send window is full", async () => {
  const outbox = new Outbox();
  outbox.update(drawing());
  const replies: (() => void)[] = [];
  const send = vi.fn<Parameters<Outbox["bind"]>[0]>(
    () => new Promise((resolve) => replies.push(() => resolve({ ok: true }))),
  );
  outbox.bind(send, [], 0);
  for (const x of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) outbox.push(points(x));
  outbox.push({
    kind: "points",
    strokeId: "stroke",
    tool: "pen",
    colorId: "ink",
    sizeId: 0,
    points: [],
    done: true,
  });
  expect(send).toHaveBeenCalledTimes(4);

  replies.shift()?.();
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(5));
  expect(send.mock.calls[4]?.[0]).toMatchObject({
    seq: 5,
    mut: {
      points: [
        [0.5, 0.5],
        [0.6, 0.5],
      ],
      done: true,
    },
  });

  const ready = outbox.flush();
  for (const reply of replies) reply();
  expect(await ready).toBe(true);
  expect(outbox.accepted.strokes[0]?.points).toHaveLength(6);
});

it("never merges queued updates past the protocol batch limit", async () => {
  const outbox = new Outbox();
  outbox.update(drawing());
  const replies: (() => void)[] = [];
  const send = vi.fn<Parameters<Outbox["bind"]>[0]>(
    () => new Promise((resolve) => replies.push(() => resolve({ ok: true }))),
  );
  outbox.bind(send, [], 0);
  for (let i = 0; i < 4; i++) outbox.push(points(i / 100)); // fills the in-flight window
  const run = (count: number): Mutation => ({
    kind: "points",
    strokeId: "stroke",
    tool: "pen",
    colorId: "ink",
    sizeId: 0,
    points: Array.from({ length: count }, (_, i) => [i / 1000, 0.5] as [number, number]),
    done: false,
  });
  outbox.push(run(LIMITS.pointsPerBatchMax));
  outbox.push(run(1)); // would exceed the limit if merged into the previous one
  outbox.push(run(1)); // fits into the one-point tail
  while (send.mock.calls.length < 6) {
    const before = send.mock.calls.length;
    replies.shift()?.();
    await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThan(before));
  }
  expect(send.mock.calls).toHaveLength(6);
  const lengths = send.mock.calls.map(([payload]) =>
    payload.mut.kind === "points" ? payload.mut.points.length : 0,
  );
  expect(Math.max(...lengths)).toBe(LIMITS.pointsPerBatchMax);
  expect(lengths.slice(4)).toEqual([LIMITS.pointsPerBatchMax, 2]);
});
