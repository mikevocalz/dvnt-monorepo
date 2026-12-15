import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { shouldRunScannerCamera } from "./scanner-camera-activity.ts";

test("the camera runs only on the focused scanner screen of a foreground app", () => {
  assert.equal(shouldRunScannerCamera({ screenFocused: true, appState: "active" }), true);
});

test("the camera stops when another screen covers the scanner", () => {
  assert.equal(shouldRunScannerCamera({ screenFocused: false, appState: "active" }), false);
});

test("the camera stops when the app is backgrounded or covered by a system sheet", () => {
  for (const appState of ["background", "inactive", "unknown", "extension"])
    assert.equal(shouldRunScannerCamera({ screenFocused: true, appState }), false, appState);
});

const screen = readFileSync(
  new URL("../routes/screens/(protected)/events/[id]/scanner.tsx", import.meta.url), "utf8");

test("the scanner screen drives the camera from focus and app state, never a constant", () => {
  assert.doesNotMatch(screen, /isActive=\{true\}/);
  assert.match(screen, /isActive=\{cameraActive\}/);
  assert.match(screen, /shouldRunScannerCamera\(\{ screenFocused: useIsFocused\(\), appState \}\)/);
});

test("scanning does not log on every camera frame", () => {
  assert.doesNotMatch(screen, /console\.(log|debug)\(/);
});
