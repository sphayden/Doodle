import { encode } from "uqr";
import { expect, it, vi } from "vitest";
import { inviteMatrix } from "../src/components/InviteQr";

it("encodes the canonical room URL as a square QR matrix with a quiet zone", () => {
  const encoder = vi.fn(encode);
  const { size, data } = inviteMatrix("https://doodle.example", "WREN", encoder);

  expect(encoder).toHaveBeenCalledExactlyOnceWith("https://doodle.example/r/WREN", { border: 4 });
  expect(size).toBeGreaterThan(8);
  expect(data).toHaveLength(size);
  expect(data.every((row) => row.length === size)).toBe(true);
  expect(data.some((row) => row.some(Boolean))).toBe(true);
  expect(data.slice(0, 4).every((row) => row.every((cell) => !cell))).toBe(true);
});
