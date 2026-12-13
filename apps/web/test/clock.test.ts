import { expect, it } from "vitest";
import { clockSample } from "../src/clock";

it("accounts for half the RTT, smooths small changes and resets a large clock jump", () => {
  expect(clockSample(1000, 400, 100)).toBe(650);
  expect(clockSample(1000, 400, 100, 600)).toBe(610);
  expect(clockSample(5000, 400, 100, 600)).toBe(4650);
});
