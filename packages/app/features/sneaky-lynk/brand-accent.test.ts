import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { color } from "../../lib/theme/tokens.ts";

const appRoot = join(import.meta.dirname, "../..");
const lynkSurface = [
  "features/sneaky-lynk",
  "lib/lynk",
  "features/routes/screens/(protected)/sneaky-lynk",
  "features/screens/(protected)/lynk",
];
const retiredAccent = /#3FDCFF|rgba\(\s*63\s*,\s*220\s*,\s*255/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

test("the Lynk accent is the design token, not the retired neon cyan", () => {
  assert.equal(color.cyan, "#379ED8");
  const offenders = lynkSurface
    .flatMap((dir) => sourceFiles(join(appRoot, dir)))
    .filter((file) => retiredAccent.test(readFileSync(file, "utf8")))
    .map((file) => relative(appRoot, file));
  assert.deepEqual(offenders, []);
});
