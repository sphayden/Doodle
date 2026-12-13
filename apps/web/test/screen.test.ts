import type { RoomSnapshot } from "@doodle/protocol";
import { expect, it } from "vitest";
import { screenFor } from "../src/screen";
import { roomSnapshot } from "./snapshot";

it("selects the phase, reveal, editor, watcher, submitted, and earlier cutoff screens", () => {
  expect(screenFor(roomSnapshot, 0)).toBe("lobby");
  const drawing = {
    ...roomSnapshot,
    phase: "drawing",
    startsAt: 100,
    deadlineAt: 300,
    you: { ...roomSnapshot.you, inRound: true },
    view: {
      phase: "drawing",
      word: "Apple",
      wordResult: {
        options: ["Apple", "Pear", "Melon", "Kiwi"],
        tallies: [2, 0, 0, 0],
        tied: [],
        chosen: "Apple",
        random: false,
      },
      participantCount: 2,
      submittedCount: 0,
      hidden: [],
      endCheck: { kind: "awayWait", endsAt: 200, waitingFor: ["other"] },
    },
  } satisfies RoomSnapshot;

  expect(screenFor(drawing, 99)).toBe("reveal");
  expect(screenFor(drawing, 100)).toBe("drawing");
  expect(screenFor(drawing, 199)).toBe("drawing");
  expect(screenFor(drawing, 200)).toBe("timesUp");
  expect(screenFor({ ...drawing, you: { ...drawing.you, inRound: false } }, 200)).toBe("watcher");
  expect(screenFor({ ...drawing, you: { ...drawing.you, submitted: true } }, 200)).toBe("submitted");
});
