import test from "node:test";
import assert from "node:assert/strict";
import { startLegacyScan, type LegacyScanEngine } from "./legacy-scan.ts";

/** Behaves like html5-qrcode: every frame without a code calls the 4th argument, if given. */
function engine(options: { frames: Array<string | null>; startError?: unknown }): LegacyScanEngine {
  return {
    start(_camera, _config, onDecoded, onFrameWithoutCode: ((message: string) => void) | undefined) {
      if (options.startError !== undefined) return Promise.reject(options.startError);
      for (const frame of options.frames) {
        if (frame === null) onFrameWithoutCode?.("QR code parse error, error = NotFoundException");
        else onDecoded(frame);
      }
      return Promise.resolve(null);
    },
  };
}

test("frames with no code in view report nothing, however long the camera idles", async () => {
  const errors: string[] = [];
  const decoded: string[] = [];
  const started = await startLegacyScan(
    engine({ frames: [...Array.from({ length: 600 }, () => null), "ticket-token", null, null] }),
    { onDecoded: (text) => decoded.push(text), onStartFailed: (message) => errors.push(message) },
  );
  assert.equal(started, true);
  assert.deepEqual(errors, []);
  assert.deepEqual(decoded, ["ticket-token"]);
});

test("a camera that cannot start is reported once, with its reason", async () => {
  const errors: string[] = [];
  const started = await startLegacyScan(
    engine({ frames: [], startError: new Error("Permission denied") }),
    { onDecoded: () => {}, onStartFailed: (message) => errors.push(message) },
  );
  assert.equal(started, false);
  assert.deepEqual(errors, ["Permission denied"]);
});

test("a start failure that is not an Error is still readable", async () => {
  const errors: string[] = [];
  await startLegacyScan(engine({ frames: [], startError: "NotAllowedError" }),
    { onDecoded: () => {}, onStartFailed: (message) => errors.push(message) });
  assert.deepEqual(errors, ["NotAllowedError"]);
});
