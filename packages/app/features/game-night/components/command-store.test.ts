/**
 * node --test packages/app/features/game-night/components/command-store.test.ts
 *
 * Each `useCommand()` call (ready, start, seat, kick, judge, play...) owns a
 * controller. A failure or an in-flight RPC on one button must not show on
 * another, and a double click must fire the RPC once.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  COMMAND_ERROR_TTL_MS,
  createCommandController,
} from "./command-store.ts";

const describe = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong";

test("two controllers keep separate pending and error state", async () => {
  const a = createCommandController(describe);
  const b = createCommandController(describe);
  let release!: () => void;
  const inFlight = a.run(() => new Promise<void>((r) => (release = r)));
  assert.equal(a.store.getState().pending, true);
  assert.equal(b.store.getState().pending, false);

  const ok = await b.run(async () => {
    throw new Error("not_host");
  });
  assert.equal(ok, false);
  assert.equal(b.store.getState().error, "not_host");
  assert.equal(a.store.getState().error, null);

  release();
  assert.equal(await inFlight, true);
  assert.equal(a.store.getState().pending, false);
  a.dispose();
  b.dispose();
});

test("a second run while one is in flight is dropped", async () => {
  const c = createCommandController(describe);
  let calls = 0;
  let release!: () => void;
  const first = c.run(() => {
    calls++;
    return new Promise<void>((r) => (release = r));
  });
  assert.equal(
    await c.run(async () => {
      calls++;
    }),
    false,
  );
  release();
  await first;
  assert.equal(calls, 1);
  c.dispose();
});

test("errors clear themselves after the TTL", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const c = createCommandController(describe);
    await c.run(async () => {
      throw new Error("rate_limited");
    });
    assert.equal(c.store.getState().error, "rate_limited");
    mock.timers.tick(COMMAND_ERROR_TTL_MS - 1);
    assert.equal(c.store.getState().error, "rate_limited");
    mock.timers.tick(1);
    assert.equal(c.store.getState().error, null);
  } finally {
    mock.timers.reset();
  }
});

test("after dispose a late failure leaves the store alone", async () => {
  const c = createCommandController(describe);
  let fail!: (e: Error) => void;
  const pending = c.run(
    () => new Promise<void>((_, reject) => (fail = reject)),
  );
  c.dispose();
  fail(new Error("room_closed"));
  assert.equal(await pending, false);
  assert.equal(c.store.getState().error, null);
});

test("activate after dispose re-arms the controller (StrictMode remount)", async () => {
  const c = createCommandController(describe);
  c.dispose();
  c.activate();
  await c.run(async () => {
    throw new Error("not_member");
  });
  assert.equal(c.store.getState().error, "not_member");
  assert.equal(c.store.getState().pending, false);
  c.dispose();
});
