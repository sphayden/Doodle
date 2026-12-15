import { expect, it } from "vitest";

const checkerUrl = new URL("../../../scripts/check-theme.mjs", import.meta.url).href;
const { themeViolations } = (await import(checkerUrl)) as {
  themeViolations: (source: string, markup?: boolean) => { line: number; label: string }[];
};

it.each([
  '<div style={{ background: "white" }} />',
  '<rect fill="black" stroke="tomato" />',
  'ctx.fillStyle = "red"; ctx.font = "18px Arial";',
  '<p style={{ font: "12px Georgia, serif" }} />',
  '<p style={{ outline: "2px solid red", boxShadow: "0 0 4px black" }} />',
  '<p style={{ fontFamily: "Comic Sans" }} />',
  '<p style={{ color: "#fff" }} />',
  '<p style="background: white">Text</p>',
])("flags %s", (source) => {
  expect(themeViolations(source, true).length).toBeGreaterThan(0);
});

it("accepts theme variables and inherited SVG paint", () => {
  expect(themeViolations('<path fill="currentColor" stroke="none" />')).toEqual([]);
  expect(themeViolations('<p style="outline: 2px solid var(--rule)">Text</p>', true)).toEqual([]);
  expect(
    themeViolations('ctx.fillStyle = token("--paper"); ctx.font = token("--export-caption-font");'),
  ).toEqual([]);
});
