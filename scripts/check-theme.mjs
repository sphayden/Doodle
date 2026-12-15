import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const root = new URL("../apps/web/src/", import.meta.url);
const allowedPaint = "(?:var\\(--|currentColor\\b|inherit\\b|transparent\\b|none\\b)";
const literal = "['\"`]";
const forbidden = [
  ["hex colour", /(?<![\w%])#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\w-])/i],
  ["colour function", /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\s*\(/i],
  ["font declaration", /\b(?:font-family|font)\s*:\s*(?!\s|var\(--)/i],
  [
    "inline colour or font literal",
    new RegExp(
      `\\b(?:fontFamily|color|backgroundColor|borderColor|background|font|outline|boxShadow|border|fill|stroke)\\s*:\\s*${literal}(?!${allowedPaint})`,
    ),
  ],
  [
    "SVG paint literal",
    new RegExp(`\\b(?:fill|stroke|stop-color)\\s*=\\s*${literal}(?!${allowedPaint}|url\\(#)`, "i"),
  ],
  ["canvas colour or font literal", /\.(?:fillStyle|strokeStyle|font)\s*=\s*['"`]/],
];
const cssPaint =
  /(?:^|[{"';])\s*(?:color|background(?:-color)?|border(?:-color)?|outline(?:-color)?|box-shadow|fill|stroke)\s*:\s*([^;}"']+)/gi;
const cssPaintWord = /\b[a-z][a-z-]*\b/gi;
const cssKeywords = new Set(
  "none currentcolor transparent inherit initial unset revert auto solid dashed dotted double groove ridge inset outset hidden medium thick thin px rem em vh vw dpx pt calc min max clamp".split(
    " ",
  ),
);

export function themeViolations(source, markup = false) {
  return source.split("\n").flatMap((line, index) => {
    const labels = forbidden.filter(([, pattern]) => pattern.test(line)).map(([label]) => label);
    if (markup) {
      for (const [, value] of line.matchAll(cssPaint)) {
        const tokens = value.replace(/(?:var\(--[\w-]+\)|url\([^)]*\))/gi, "");
        const words = tokens.match(cssPaintWord) ?? [];
        if (words.some((word) => !cssKeywords.has(word.toLowerCase()))) {
          labels.push("literal CSS colour");
          break;
        }
      }
    }
    return labels.map((label) => ({ line: index + 1, label }));
  });
}

function checkFile(path) {
  for (const { line, label } of themeViolations(
    readFileSync(path, "utf8"),
    /\.(?:css|html|svg)$/.test(path.pathname),
  )) {
    console.error(`${path.pathname}:${line}: ${label} belongs in theme.css`);
    process.exitCode = 1;
  }
}

function check(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (directory === root && entry.name === "theme") continue;
    const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) check(path);
    else if (/\.(?:[cm]?[jt]sx?|css|html|svg)$/.test(entry.name)) checkFile(path);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  check(root);
  checkFile(new URL("../apps/web/index.html", import.meta.url));
}
