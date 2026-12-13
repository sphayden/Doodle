import { readFileSync } from "node:fs";

const theme = readFileSync(new URL("../src/theme/theme.css", import.meta.url), "utf8");
const imports = readFileSync(new URL("../src/theme/fonts.ts", import.meta.url), "utf8");
const families = new Map([
  ["fraunces", "display"],
  ["instrument-sans", "ui"],
  ["ibm-plex-mono", "mono"],
]);
let checked = 0;
for (const [, specifier] of imports.matchAll(/import "(@fontsource[^"]+\.css)";/g)) {
  const [, packageName, name] = specifier.split("/");
  const token = families.get(packageName);
  if (!token) throw new Error(`No theme token for ${specifier}`);
  const css = readFileSync(new URL(import.meta.resolve(specifier)), "utf8");
  const declared = [...css.matchAll(/font-family:\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
  if (
    !declared.length ||
    declared.some(
      (family) =>
        !theme.includes(`--font-${token}: '${family}',`) && !theme.includes(`--font-${token}: "${family}",`),
    )
  ) {
    throw new Error(`Theme token --font-${token} does not match the installed font in ${name}`);
  }
  checked++;
}
if (checked !== 6) throw new Error(`Expected six Fontsource imports, found ${checked}`);
