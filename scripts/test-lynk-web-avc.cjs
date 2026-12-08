const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const root = process.env.LYNK_WATCH_PACKAGE ||
  path.dirname(require.resolve("@moq/watch", { paths: [process.cwd(), path.join(__dirname, "../apps/web")] }));
const helper = import(pathToFileURL(path.join(root, "lynk-avc-input.js")));
const sps = [0x67, 0x64, 0x00, 0x28];
const pps = [0x68, 0xe0];
const idr = [0x65, 0x81, 0x00, 0x03, 0x04];
const delta = [0x41, 0x8a];
const bytes = (...parts) => Uint8Array.from(parts.flat());
const annex = [0, 0, 0, 1];
const annexShort = [0, 0, 1];

test("normalizes mixed Annex B start codes and carries the SPS/PPS decoder description", async () => {
  const { lynkAvcInput } = await helper;
  const parsed = lynkAvcInput(bytes(annex, sps, annexShort, pps, annex, idr, [0, 0]), {});
  assert.deepEqual(parsed.description, bytes([1, 0x64, 0, 0x28, 255, 225, 0, 4], sps, [1, 0, 2], pps));
  assert.deepEqual(parsed.payload, bytes([0, 0, 0, 4], sps, [0, 0, 0, 2], pps, [0, 0, 0, 5], idr));
});

test("does not expose incomplete inputs; each receiver keeps only its own parameters", async () => {
  const { lynkAvcInput } = await helper;
  const host={}, viewer={};
  assert.equal(lynkAvcInput(bytes(annex, delta), host), undefined);
  assert.equal(lynkAvcInput(bytes(annex, sps, annex, pps), host), undefined);
  assert.equal(lynkAvcInput(bytes(annex, delta), viewer), undefined);
  const old = lynkAvcInput(bytes(annex, delta), host);
  assert.deepEqual(old.payload, bytes([0, 0, 0, 2], delta));
  const changed = lynkAvcInput(bytes(annex, [0x67, 0x42, 0x80, 0x20], annex, pps, annex, idr), host);
  assert.notDeepEqual(old.description, changed.description);
  assert.equal(lynkAvcInput(bytes([0x65]), {}), undefined);
});
