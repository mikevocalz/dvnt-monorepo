/**
 * node --test packages/ui/src/video/RoomTimer.countdown.test.ts
 *
 *
 * `countdownAt` takes `now`, so the expiry rule is testable without a clock, a
 * timer, or a renderer. This rule was written twice before, once per platform;
 * these assertions are why it is written once. The `hook:` tests at the bottom
 * cover `useRoomCountdown` itself: when `onTimeUp` fires and which one.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";

import {
  countdownAt,
  useRoomCountdown,
  FREE_ROOM_DURATION_MS,
  COUNTDOWN_THRESHOLD_MS,
  type Countdown,
} from "./RoomTimer.countdown.ts";

const T0 = 1_700_000_000_000;
const at = (elapsedMs: number) => countdownAt(T0, FREE_ROOM_DURATION_MS, T0 + elapsedMs);

test("limited rooms show time from the start, not only the last minute", () => {
  assert.equal(at(0).visible, true);
  assert.equal(at(0).display, "5:00");
  assert.equal(at(FREE_ROOM_DURATION_MS - COUNTDOWN_THRESHOLD_MS - 1).visible, true);
  assert.equal(at(FREE_ROOM_DURATION_MS - COUNTDOWN_THRESHOLD_MS - 1).warning, false);
});

test("warns exactly at thirty seconds", () => {
  assert.equal(COUNTDOWN_THRESHOLD_MS, 30_000);
  assert.equal(at(FREE_ROOM_DURATION_MS - COUNTDOWN_THRESHOLD_MS).warning, true);
});

test("formats m:ss with a padded seconds field", () => {
  assert.equal(at(FREE_ROOM_DURATION_MS - 60_000).display, "1:00");
  assert.equal(at(FREE_ROOM_DURATION_MS - 7_000).display, "0:07");
  assert.equal(at(FREE_ROOM_DURATION_MS - 59_000).display, "0:59");
});

test("preserves an explicit expired state instead of silently disappearing", () => {
  const done = at(FREE_ROOM_DURATION_MS);
  assert.equal(done.visible, true);
  assert.equal(done.warning, false);
  assert.equal(done.expired, true);
  assert.equal(done.remainingMs, 0);
});

test("a clock that jumps past the end clamps instead of going negative", () => {
  const late = at(FREE_ROOM_DURATION_MS + 60_000);
  assert.equal(late.remainingMs, 0);
  assert.equal(late.display, "0:00");
  assert.equal(late.expired, true);
});

test("rounds up, so the badge never shows 0:00 while time remains", () => {
  // 500ms left is still time; showing 0:00 would read as expired.
  assert.equal(at(FREE_ROOM_DURATION_MS - 500).display, "0:01");
  assert.equal(at(FREE_ROOM_DURATION_MS - 500).expired, false);
});

test("a paid room with a longer allowance uses the same rule", () => {
  const hour = 60 * 60 * 1000;
  const c = countdownAt(T0, hour, T0 + hour - 30_000);
  assert.equal(c.visible, true);
  assert.equal(c.display, "0:30");
});

test("invalid or unlimited deadlines do not invent a timer", () => {
  for (const deadline of [NaN, Infinity]) {
    const result = countdownAt(0, deadline, T0);
    assert.equal(result.visible, false);
    assert.equal(result.expired, false);
  }
});

// ── useRoomCountdown ────────────────────────────────────────────────────────
// The hook half: rendered with react-dom into a happy-dom document, with the
// clock (Date + setInterval) mocked so a test can step through the deadline.


type HookArgs = { startedAt?: number; durationMs?: number; onTimeUp?: () => void; endsAt?: string | null };

function mountHook(initial: HookArgs) {
  const win = new Window();
  const g = globalThis as Record<string, unknown>;
  g.window = win;
  g.document = win.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const results: Countdown[] = [];
  function Probe(args: HookArgs) {
    results.push(useRoomCountdown(args.startedAt, args.durationMs, args.onTimeUp, args.endsAt));
    return null;
  }
  const root: Root = createRoot(win.document.createElement("div") as unknown as HTMLElement);
  const render = async (args: HookArgs) => {
    await act(async () => {
      root.render(createElement(Probe, args));
    });
  };
  const advance = async (ms: number) => {
    await act(async () => {
      mock.timers.tick(ms);
    });
  };
  const unmount = async () => {
    await act(async () => root.unmount());
    delete g.window;
    delete g.document;
    // Release the window's timers and handles before the next test.
    await win.happyDOM.close();
  };
  return { results, render, advance, unmount, latest: () => results[results.length - 1] };
}

function withClock(fn: () => Promise<void>) {
  return async () => {
    mock.timers.enable({ apis: ["Date", "setInterval"], now: T0 });
    try {
      await fn();
    } finally {
      mock.timers.reset();
    }
  };
}

test("hook: a room already past its deadline fires onTimeUp once, on mount", withClock(async () => {
  const onTimeUp = mock.fn();
  const args = { startedAt: T0 - FREE_ROOM_DURATION_MS - 1_000, onTimeUp };
  const h = mountHook(args);
  await h.render(args);
  assert.equal(onTimeUp.mock.callCount(), 1);
  assert.equal(h.latest().expired, true);
  await h.advance(5_000);
  assert.equal(onTimeUp.mock.callCount(), 1);
  await h.unmount();
}));

test("hook: the onTimeUp passed on the latest render is the one called", withClock(async () => {
  const first = mock.fn();
  const second = mock.fn();
  const h = mountHook({ startedAt: T0, onTimeUp: first });
  await h.render({ startedAt: T0, onTimeUp: first });
  await h.advance(10_000);
  await h.render({ startedAt: T0, onTimeUp: second });
  await h.advance(FREE_ROOM_DURATION_MS);
  assert.equal(first.mock.callCount(), 0);
  assert.equal(second.mock.callCount(), 1);
  await h.unmount();
}));

test("hook: fires once per deadline, and again for a new deadline", withClock(async () => {
  const onTimeUp = mock.fn();
  const end1 = new Date(T0 + 3_000).toISOString();
  const h = mountHook({ endsAt: end1, onTimeUp });
  await h.render({ endsAt: end1, onTimeUp });
  assert.equal(h.latest().display, "0:03");
  await h.advance(3_000);
  assert.equal(onTimeUp.mock.callCount(), 1);
  await h.advance(10_000);
  assert.equal(onTimeUp.mock.callCount(), 1);
  // Half a second past the last interval tick, so the hook's `now` is stale.
  await h.advance(500);
  // Extended: the new deadline shows at once, not after the next interval tick.
  const end2 = new Date(Date.now() + 60_000).toISOString();
  await h.render({ endsAt: end2, onTimeUp });
  assert.equal(h.latest().display, "1:00");
  assert.equal(h.latest().expired, false);
  await h.advance(60_000);
  assert.equal(onTimeUp.mock.callCount(), 2);
  await h.unmount();
}));
