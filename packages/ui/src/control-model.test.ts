import assert from "node:assert/strict";
import test from "node:test";

import {
  FALLBACK_NAMES,
  type NamedControl,
  controlName,
  createMissingNameReporter,
  missingNameWarning,
  progressValue,
} from "./control-model.ts";

/** Tron's own check (dist/components/forms/toggle-model.js `requireName`). */
function tronWouldThrow(label: string | undefined, accessibilityLabel: string | undefined): boolean {
  const name = accessibilityLabel?.trim() ? accessibilityLabel : label?.trim() ? label : "";
  return !name;
}

test("the name passed to Tron is never one it throws on", () => {
  const inputs: (string | undefined)[] = [undefined, "", "   ", "Push notifications"];
  for (const control of ["switch", "checkbox", "progress"] as const) {
    for (const a11y of inputs) {
      for (const label of inputs) {
        const name = controlName(control, a11y, label);
        assert.equal(tronWouldThrow(undefined, name), false, `${control} ${String(a11y)} ${String(label)}`);
      }
    }
  }
});

test("an explicit accessible name wins, then the visible label, then the fallback", () => {
  assert.equal(controlName("switch", "Mute all", "Notifications"), "Mute all");
  assert.equal(controlName("switch", undefined, "Notifications"), "Notifications");
  assert.equal(controlName("switch", "  ", "Notifications"), "Notifications");
  assert.equal(controlName("switch", undefined, undefined), FALLBACK_NAMES.switch);
  assert.equal(controlName("checkbox", "", ""), "Checkbox");
  assert.equal(controlName("progress", undefined, undefined), "Progress");
});

test("progress is clamped to 0..100", () => {
  assert.equal(progressValue(45), 45);
  assert.equal(progressValue(-3), 0);
  assert.equal(progressValue(140), 100);
  assert.equal(progressValue(0), 0);
  assert.equal(progressValue(100), 100);
});

test("a value Tron would throw on becomes an empty bar", () => {
  assert.equal(progressValue(Number.NaN), 0);
  assert.equal(progressValue(Number.POSITIVE_INFINITY), 0);
  assert.equal(progressValue(null), 0);
  assert.equal(progressValue(undefined), 0);
});

test("falling back to the generic name is reported; a real name is not", () => {
  const missing: NamedControl[] = [];
  const report = (control: NamedControl) => missing.push(control);

  controlName("switch", "Pause All", undefined, report);
  controlName("checkbox", undefined, "I agree", report);
  assert.deepEqual(missing, []);

  controlName("switch", undefined, undefined, report);
  controlName("checkbox", "  ", "", report);
  controlName("progress", undefined, undefined, report);
  assert.deepEqual(missing, ["switch", "checkbox", "progress"]);
});

test("the development warning names the control and the props to pass", () => {
  for (const control of ["switch", "checkbox", "progress"] as const) {
    const message = missingNameWarning(control);
    assert.match(message, new RegExp(`A ${control} was rendered without`));
    assert.match(message, /accessibilityLabel/);
    assert.match(message, new RegExp(`"${FALLBACK_NAMES[control]}"`));
  }
});

test("the reporter warns once per control kind and never in production", () => {
  const warnings: string[] = [];
  let production = true;
  const report = createMissingNameReporter(
    (message) => warnings.push(message),
    () => production,
  );

  report("progress");
  assert.deepEqual(warnings, []);

  production = false;
  report("progress");
  report("progress");
  report("switch");
  assert.deepEqual(warnings, [missingNameWarning("progress"), missingNameWarning("switch")]);
});
