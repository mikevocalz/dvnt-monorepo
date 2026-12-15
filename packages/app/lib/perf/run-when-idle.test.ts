import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { runWhenIdle } from "./run-when-idle.ts";

type RequestIdle = (callback: () => void, options?: { timeout?: number }) => number;
type CancelIdle = (handle: number) => void;

const originalRequest: unknown = Reflect.get(globalThis, "requestIdleCallback");
const originalCancel: unknown = Reflect.get(globalThis, "cancelIdleCallback");

function stubIdle(request: RequestIdle | undefined, cancel: CancelIdle | undefined): void {
  Reflect.set(globalThis, "requestIdleCallback", request);
  Reflect.set(globalThis, "cancelIdleCallback", cancel);
}

afterEach(() => {
  Reflect.set(globalThis, "requestIdleCallback", originalRequest);
  Reflect.set(globalThis, "cancelIdleCallback", originalCancel);
});

describe("runWhenIdle", () => {
  it("runs the task through requestIdleCallback with a deadline", () => {
    const scheduled: { callback: () => void; timeout?: number }[] = [];
    stubIdle(
      (callback, options) => {
        scheduled.push({ callback, timeout: options?.timeout });
        return scheduled.length;
      },
      () => {},
    );

    let runs = 0;
    runWhenIdle(() => {
      runs += 1;
    });

    assert.equal(runs, 0, "the task must not run synchronously");
    assert.equal(scheduled.length, 1);
    assert.equal(typeof scheduled[0].timeout, "number");
    scheduled[0].callback();
    assert.equal(runs, 1);
  });

  it("cancels the scheduled idle callback", () => {
    const cancelled: number[] = [];
    stubIdle(
      () => 42,
      (handle) => {
        cancelled.push(handle);
      },
    );

    const cancel = runWhenIdle(() => {});
    cancel();

    assert.deepEqual(cancelled, [42]);
  });

  it("falls back to a macrotask where requestIdleCallback is missing", async () => {
    stubIdle(undefined, undefined);

    let runs = 0;
    runWhenIdle(() => {
      runs += 1;
    });
    assert.equal(runs, 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(runs, 1);
  });

  it("does not run a cancelled fallback task", async () => {
    stubIdle(undefined, undefined);

    let runs = 0;
    const cancel = runWhenIdle(() => {
      runs += 1;
    });
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(runs, 0);
  });
});
