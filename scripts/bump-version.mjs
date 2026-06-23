import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgPath = resolve(__dirname, "../package.json");

const text = readFileSync(pkgPath, "utf8");

const match = text.match(/"version":\s*"(\d+\.\d+\.\d+)"/);
if (!match) {
  console.warn("bump-version: version field not found or not standard semver — skipping");
  process.exit(0);
}

const oldVersion = match[1];
const parts = oldVersion.split(".");
const newVersion = `${parts[0]}.${parts[1]}.${Number(parts[2]) + 1}`;

const updated = text.replace(
  `"version": "${oldVersion}"`,
  `"version": "${newVersion}"`
);

writeFileSync(pkgPath, updated, "utf8");
console.log(`bumped ${oldVersion} -> ${newVersion}`);
