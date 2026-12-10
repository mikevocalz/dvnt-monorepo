/**
 * node --test packages/app/features/sneaky-lynk/ui/control-haptics.test.ts
 *
 * A dock press fires exactly one haptic: Leave a warning, every other control
 * a light tap. Before this, Leave and React each buzzed twice per tap.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { fireControlHaptic, type ControlHaptic } from "./control-haptics.ts";

function fakeHaptics(fail = false) {
  const calls: string[] = [];
  const settle = () => (fail ? Promise.reject(new Error("no haptics")) : Promise.resolve());
  return {
    calls,
    api: {
      ImpactFeedbackStyle: { Light: "light" },
      NotificationFeedbackType: { Warning: "warning" },
      impactAsync: (style: unknown) => { calls.push(`impact:${String(style)}`); return settle(); },
      notificationAsync: (type: unknown) => { calls.push(`notification:${String(type)}`); return settle(); },
    },
  };
}

const cases: Array<[ControlHaptic, string[]]> = [
  ["light", ["impact:light"]],
  ["warning", ["notification:warning"]],
  ["none", []],
];

for (const [kind, expected] of cases) {
  test(`${kind} press fires ${expected.length} haptic`, () => {
    const { calls, api } = fakeHaptics();
    fireControlHaptic(kind, api);
    assert.deepEqual(calls, expected);
  });
}

test("a device without haptics does not raise an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const { calls, api } = fakeHaptics(true);
    fireControlHaptic("warning", api);
    fireControlHaptic("light", api);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 2);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
