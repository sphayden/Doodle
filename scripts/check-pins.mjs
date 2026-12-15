// Allow exact semver and workspace:* references to packages in this repository.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const rootManifest = join(root, "package.json");
const files = [rootManifest];
for (const dir of ["packages", "apps"]) {
  const base = join(root, dir);
  if (!existsSync(base)) continue;
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(base, entry.name, "package.json");
    if (existsSync(file)) files.push(file);
  }
}

const manifests = files.map((file) => ({
  file,
  pkg: JSON.parse(readFileSync(file, "utf8")),
}));
const internal = new Set(manifests.slice(1).map(({ pkg }) => pkg.name));
const numeric = "(?:0|[1-9][0-9]*)";
const prereleaseId = `(?:${numeric}|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)`;
const buildId = "[0-9A-Za-z-]+";
const exact = new RegExp(
  `^${numeric}\\.${numeric}\\.${numeric}(?:-${prereleaseId}(?:\\.${prereleaseId})*)?(?:\\+${buildId}(?:\\.${buildId})*)?$`,
);
const isExact = (version) => typeof version === "string" && version === version.trim() && exact.test(version);
const problems = [];
for (const { file, pkg } of manifests) {
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, version] of Object.entries(pkg[field] ?? {})) {
      if (isExact(version) || (version === "workspace:*" && internal.has(name))) continue;
      problems.push(`${file}: ${field}.${name} = ${version}`);
    }
  }
}

const { packageManager, engines } = manifests[0].pkg;
if (!isExact(packageManager?.split("pnpm@")[1]) || packageManager !== `pnpm@${engines?.pnpm}`) {
  problems.push("package.json: packageManager and engines.pnpm must agree on an exact pnpm version");
}
if (!isExact(readFileSync(join(root, ".nvmrc"), "utf8").trim())) {
  problems.push(".nvmrc: expected an exact Node version");
}
if (problems.length > 0) {
  console.error("Pin check failed:\n" + problems.join("\n"));
  process.exit(1);
}
console.log(`All dependency versions are exact (${files.length} package.json files checked).`);
