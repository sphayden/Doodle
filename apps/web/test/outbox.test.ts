import { afterEach, expect, it, vi } from "vitest";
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
  expect(send.mock.calls.length).toBeLessThan(40);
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
