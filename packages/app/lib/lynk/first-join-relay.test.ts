import assert from "node:assert/strict";
import { test } from "node:test";
import { firstJoinRelayGrant } from "./first-join-relay.ts";

const grant = { fishjamId: "demo", relayUrl: "https://relay.fishjam.io/demo?jwt=a.b.c",
  role: "participant", expiresAt: "2028-01-02T03:00:00Z" };
const ios = { userAgent: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/143", maxTouchPoints: 5, hasWebTransport: true };
test("first join on iPhone Chrome and touch iPad takes the first-party route without changing the grant", () => {
  for (const browser of [ios, { ...ios, userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/26 Safari/605.1.15" }]) {
    assert.deepEqual(firstJoinRelayGrant(grant, true, browser),
      { ...grant, relayUrl: "https://relay.dvntapp.live/moq?jwt=a.b.c" });
  }
});
test("disabled rollout, desktop Chromium with QUIC, and absent credentials stay unchanged", () => {
  assert.equal(firstJoinRelayGrant(grant, false, ios), grant);
  assert.equal(firstJoinRelayGrant(grant, true, { ...ios, userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/143", maxTouchPoints: 0 }), grant);
  assert.equal(firstJoinRelayGrant(null, true, ios), null);
});
test("a foreign endpoint, mismatched project, additional or duplicate parameters are never rewritten", () => {
  for (const relayUrl of ["https://relay.fishjam.io.other.test/demo?jwt=a.b.c",
    "https://relay.fishjam.io/other?jwt=a.b.c", "https://relay.fishjam.io/demo?jwt=a.b.c&region=other",
    "https://relay.fishjam.io/demo?jwt=a.b.c&jwt=x.y.z", "https://x@relay.fishjam.io/demo?jwt=a.b.c",
    "https://relay.fishjam.io/demo?jwt=bad"]) {
    const changed = { ...grant, relayUrl };
    assert.equal(firstJoinRelayGrant(changed, true, ios), changed);
  }
});
