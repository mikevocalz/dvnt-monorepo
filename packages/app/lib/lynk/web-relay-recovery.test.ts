import assert from "node:assert/strict";
import { test } from "node:test";
import { retryWebRelay } from "./web-relay-recovery.ts";

function handle(status = "disconnected") {
  let enabled = true, closed: undefined | null, href: URL | undefined = new URL("https://relay.invalid/");
  const transitions: boolean[] = [];
  return { enabled: { peek: () => enabled, set: (value: boolean) => { enabled = value; transitions.push(value); } },
    status: { peek: () => status }, error: { peek: () => undefined },
    url: { peek: () => href }, closed: { peek: () => closed }, transitions,
    withoutGrant: () => { href = undefined; }, close: () => { closed = null; } };
}
test("manual recovery restarts an unhealthy connection once without touching a healthy peer", () => {
  const relay = handle(), healthy = handle("connected");
  const queue: Array<() => void> = [], refresh = async () => null;
  assert.equal(retryWebRelay(() => relay, refresh, run => queue.push(run)), true);
  assert.equal(retryWebRelay(() => relay, refresh, run => queue.push(run)), false);
  assert.equal(retryWebRelay(() => healthy, refresh, run => queue.push(run)), false);
  assert.deepEqual(relay.transitions, [false]);
  queue.pop()?.();
  assert.deepEqual(relay.transitions, [false, true]);
  assert.deepEqual(healthy.transitions, []);
});
test("queued retry cannot reopen a closed or replaced relay", () => {
  for (const replace of [true, false]) {
    const relay = handle(), queued: Array<() => void> = [];
    let current = relay;
    retryWebRelay(() => current, async () => null, run => queued.push(run));
    if (replace) current = handle(); else relay.close();
    queued.pop()?.();
    assert.deepEqual(relay.transitions, [false]);
  }
});
test("a missing grant requests normal server authorization; no fallback address or token is guessed", () => {
  const relay = handle();
  relay.withoutGrant();
  let refreshes = 0;
  assert.equal(retryWebRelay(() => relay, async () => { refreshes++; }, () => assert.fail("no direct redial without authorization")), true);
  assert.equal(refreshes, 1);
  assert.deepEqual(relay.transitions, []);
});
