import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const screens = new URL("../routes/screens/(protected)/", import.meta.url);
const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, screens)), "utf8");

// The legacy editor once kept its own save: it wrote the event row directly,
// skipped the role check, and stored a device-local image URI as the cover.
// Old links must keep opening, and must open the one editor.
const LEGACY_ROUTES: [string, string][] = [
  ["edit-event/[id].tsx", "../events/[id]/edit"],
  ["events/edit/[id].tsx", "../[id]/edit"],
];

for (const [route, target] of LEGACY_ROUTES) {
  test(`${route} is the canonical event editor`, () => {
    const statements = read(route)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    assert.deepEqual(statements, [`export { default } from "${target}";`]);
  });
}

test("the canonical editor gates on the event role and uploads its media", () => {
  const editor = read("events/[id]/edit.tsx");
  assert.match(editor, /\buseEventRole\(/);
  assert.match(editor, /\buseMediaUpload\(/);
  assert.match(editor, /\buseUpdateEvent\(/);
});
