// Fails if any package.json in the workspace declares a non-exact dependency version.
// Allowed: exact semver (1.2.3, 1.2.3-beta.1) and "workspace:*" for internal packages.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const files = [join(root, "package.json")];
for (const dir of ["packages", "apps"]) {
  const base = join(root, dir);
  if (!existsSync(base)) continue;
  for (const name of readdirSync(base)) {
    const f = join(base, name, "package.json");
    if (existsSync(f)) files.push(f);
  }
}

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const problems = [];
for (const file of files) {
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, version] of Object.entries(pkg[field] ?? {})) {
      if (version === "workspace:*") continue;
      if (!EXACT.test(version)) problems.push(`${file}: ${field}.${name} = ${version}`);
    }
  }
}
if (problems.length > 0) {
  console.error("Non-exact dependency versions found:\n" + problems.join("\n"));
  process.exit(1);
}
console.log(`All dependency versions are exact (${files.length} package.json files checked).`);
