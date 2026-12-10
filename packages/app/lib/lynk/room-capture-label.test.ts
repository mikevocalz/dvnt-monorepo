import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";

// What the rooms render and call is checked by rendering them:
//   web:    scripts/test-lynk-room-wiring-dom.cjs (SecureCaptureBoundary around
//           the stage, PrintScreen reaching captureBroadcast.notifyLocalCapture,
//           conference media, RoomStage tiles, no platform warning)
//   native: scripts/test-lynk-native-room-wiring-dom.cjs (protection calling
//           captureBroadcast.notifyLocalScreenshot, RoomStage with every
//           participant, no platform warning)
// This file checks the one thing with no render: the removed chip is gone from
// the UI barrel's export list.
const load = createRequire(import.meta.url);
const probeDeps = process.env.LYNK_PROBE_DEPS;
const esbuild = load(probeDeps ? load.resolve("esbuild", { paths: [probeDeps] }) : "esbuild");
const uiDir = new URL("../../features/sneaky-lynk/ui/", import.meta.url);

/** The names the module exports, as the bundler resolves them through every re-export. */
async function exportNames(entry: string): Promise<string[]> {
  const result = await esbuild.build({
    entryPoints: [entry], bundle: true, write: false, metafile: true, format: "esm", platform: "neutral",
    logLevel: "silent", outdir: "out", jsx: "automatic",
    // Only the barrel's own files are followed; packages are not needed to list exports.
    plugins: [{ name: "external-packages", setup(build: any) {
      build.onResolve({ filter: /^[^./]/ }, ({ path }: any) => ({ path, external: true }));
    } }],
  });
  const [output] = Object.values(result.metafile.outputs) as Array<{ exports: string[] }>;
  return output.exports;
}

test("the Sneaky Lynk UI barrel no longer exports the capture disclosure chip", async () => {
  const names = await exportNames(fileURLToPath(new URL("index.ts", uiDir)));
  for (const kept of ["RoomStage", "ControlsBar", "VideoGrid"]) {
    assert.ok(names.includes(kept), `the barrel still exports ${kept}`);
  }
  // MoQ audio went with MoQ (docs/adr/005); the conference plays remote audio.
  assert.ok(!names.includes("RemoteAudioLayer"), "RemoteAudioLayer is not exported");
  assert.ok(!names.includes("CaptureDisclosureChip"), "CaptureDisclosureChip is not exported");
  assert.ok(!names.includes("ViewerDisclosureChip"), "ViewerDisclosureChip is not exported");
  // The component file is gone too, so nothing can import it directly.
  assert.equal(existsSync(new URL("CaptureDisclosureChip.tsx", uiDir)), false);
});
