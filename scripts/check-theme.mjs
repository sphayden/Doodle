import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../apps/web/src/", import.meta.url);
const forbidden = [
  ["hex colour", /(?<![\w%])#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\w-])/i],
  ["colour function", /\b(?:rgba?|hsla?|oklch|color-mix)\s*\(/i],
  ["font family", /\bfont-family\s*:/i],
  [
    "inline colour or font literal",
    /\b(?:fontFamily|color|backgroundColor|borderColor)\s*:\s*(['"`])(?!(?:var\(--|currentColor\b|inherit\b|transparent\b))/,
  ],
];

function check(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (directory === root && entry.name === "theme") continue;
    const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) check(path);
    else if (/\.(?:[cm]?[jt]sx?|css|html|svg)$/.test(entry.name)) {
      const lines = readFileSync(path, "utf8").split("\n");
      for (const [index, line] of lines.entries()) {
        for (const [label, pattern] of forbidden) {
          if (!pattern.test(line)) continue;
          console.error(`${path.pathname}:${index + 1}: ${label} belongs in theme.css`);
          process.exitCode = 1;
        }
      }
    }
  }
}

check(root);
