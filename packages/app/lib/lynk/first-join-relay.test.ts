import assert from "node:assert/strict";
import { test } from "node:test";
import { createFirstJoinRelayRouting, firstJoinRelayGrant } from "./first-join-relay.ts";
import type { RelayGrant } from "./moq-relay-authorization.ts";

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

const desktop = { userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/143", maxTouchPoints: 0, hasWebTransport: true };
function fixture(browser = desktop, enabled = true) {
  const snapshot = <T,>(initial: T) => {
    let value = initial;
    const subscribers = new Set<() => void>();
    return { peek: () => value, subscribe(fn: () => void) { subscribers.add(fn); return () => { subscribers.delete(fn); }; },
      set(next: T) { value = next; for (const fn of subscribers) fn(); } };
  };
  const status = snapshot("connecting");
  const terminalError = snapshot<unknown>(undefined);
  const selected: Array<{ grant: RelayGrant | null; scope: string }> = [];
  const pending = new Set<() => void>();
  let elapsed = Date.parse("2028-01-02T02:55:00Z");
  const routing = createFirstJoinRelayRouting({
    browser, enabled, status, terminalError,
    authorize: (next, scope) => selected.push({ grant: next, scope }),
    now: () => elapsed,
    schedule(fn, ms) {
      assert.equal(ms, 2500);
      pending.add(fn);
      return () => { pending.delete(fn); };
    },
  });
  return { routing, selected, status, terminalError, pending, expire(ms: number = 3000) {
    elapsed += ms;
    for (const fn of [...pending]) { pending.delete(fn); fn(); }
  } };
}

test("Chromium direct relay gets a short grace, then one alternate dial with the newest scoped grant", () => {
  const s = fixture();
  s.routing.authorize(grant, "room/account/subscribe");
  assert.equal(s.selected.at(-1)?.grant, grant);
  const refresh = { ...grant, relayUrl: "https://relay.fishjam.io/demo?jwt=new.b.c" };
  s.routing.authorize(refresh, "room/account/subscribe");
  assert.equal(s.pending.size, 1, "grant renewals must not extend the first-join deadline");
  s.expire();
  assert.deepEqual(s.selected.at(-1), { grant: { ...refresh, relayUrl: "https://relay.dvntapp.live/moq?jwt=new.b.c" }, scope: "room/account/subscribe" });
  s.status.set("connecting");
  assert.equal(s.pending.size, 0, "no relay oscillation");
});

test("healthy direct transport stays direct, but a subsequent drop can take the bounded alternate path", () => {
  const s = fixture();
  s.routing.authorize(grant, "room/account/publish");
  s.status.set("connected"); s.expire();
  assert.equal(s.selected.length, 1);
  s.status.set("connecting"); s.expire();
  assert.match(s.selected.at(-1)?.grant?.relayUrl ?? "", /^https:\/\/relay\.dvntapp\.live\//);
});

test("a terminal SDK error, expired grant, or departed scope never authorizes fallback", () => {
  for (const stop of [
    (s: ReturnType<typeof fixture>) => s.terminalError.set({ code: 2 }),
    (s: ReturnType<typeof fixture>) => s.expire(5 * 60 * 1000),
    (s: ReturnType<typeof fixture>) => s.routing.close(),
    (s: ReturnType<typeof fixture>) => s.routing.authorize(null, "different-room"),
  ]) {
    const s = fixture();
    s.routing.authorize(grant, "room/account/subscribe");
    stop(s); s.expire();
    assert.equal(s.selected.some(x => x.grant?.relayUrl.includes("relay.dvntapp.live")), false);
  }
});

test("WebSocket-only first join stays immediate and the rollout flag still defaults off", () => {
  const mobile = fixture(ios); mobile.routing.authorize(grant, "mobile");
  assert.match(mobile.selected.at(-1)?.grant?.relayUrl ?? "", /^https:\/\/relay\.dvntapp\.live\//);
  assert.equal(mobile.pending.size, 0);
  const disabled = fixture(desktop, false); disabled.routing.authorize(grant, "desktop");
  disabled.expire(); assert.equal(disabled.selected.length, 1);
  assert.equal(disabled.selected[0].grant, grant);
});

test("a queued old timeout cannot affect a new room or clear its independent timer", () => {
  const s = fixture();
  s.routing.authorize(grant, "old-room");
  const delayed = [...s.pending][0];
  s.routing.authorize(grant, "new-room");
  delayed();
  assert.equal(s.selected.at(-1)?.grant, grant);
  assert.equal(s.pending.size, 1);
  s.expire();
  assert.equal(s.selected.at(-1)?.scope, "new-room");
  assert.match(s.selected.at(-1)?.grant?.relayUrl ?? "", /^https:\/\/relay\.dvntapp\.live\//);
});
