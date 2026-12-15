import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ERROR_TOAST_DURATION_MS,
  createToast,
  safeDuration,
  toTronToast,
  type ToastStoreLike,
  type TronToastOptions,
} from "./toast-api.ts";

function recorder(): ToastStoreLike & { shown: TronToastOptions[]; dismissed: (string | undefined)[] } {
  const shown: TronToastOptions[] = [];
  const dismissed: (string | undefined)[] = [];
  return {
    shown,
    dismissed,
    show(options) {
      shown.push(options);
      return options.id ?? `toast-${shown.length}`;
    },
    dismiss(id) {
      dismissed.push(id);
      return true;
    },
  };
}

/** Tron's own duration check (dist/components/feedback/toast-model.js). */
function tronAcceptsDuration(duration: number | undefined): boolean {
  return duration === undefined || duration === Infinity || (Number.isFinite(duration) && duration > 0);
}

test("each kind maps to a Tron tone", () => {
  assert.equal(toTronToast("success", "Saved")?.tone, "success");
  assert.equal(toTronToast("error", "Failed")?.tone, "danger");
  assert.equal(toTronToast("info", "FYI")?.tone, "info");
  assert.equal(toTronToast("message", "Hello")?.tone, "neutral");
  assert.equal(toTronToast("warning", "Careful")?.tone, "neutral");
});

test("a warning has no Tron tone, so it is announced assertively instead", () => {
  assert.equal(toTronToast("warning", "Careful")?.live, "alert");
  assert.equal(toTronToast("info", "FYI")?.live, undefined);
});

test("an error clears itself instead of staying until dismissed", () => {
  assert.equal(toTronToast("error", "Checkout failed")?.duration, ERROR_TOAST_DURATION_MS);
  assert.equal(toTronToast("error", "Checkout failed", { duration: 2000 })?.duration, 2000);
  assert.equal(toTronToast("success", "Saved")?.duration, undefined, "others use the store default");
});

test("an error with an action keeps Tron's stay-until-dismissed rule", () => {
  const withAction = toTronToast("error", "Upload failed", { action: { label: "Retry", onPress: () => {} } });
  assert.equal(withAction?.duration, undefined);
  assert.equal(withAction?.action?.label, "Retry");
});

test("sonner's onClick is accepted as the action handler", () => {
  let pressed = 0;
  const tron = toTronToast("message", "Removed", { action: { label: "Undo", onClick: () => pressed++ } });
  tron?.action?.onPress();
  assert.equal(pressed, 1);
});

test("an action without a handler or a label is dropped, not shown as a dead button", () => {
  assert.equal(toTronToast("message", "x", { action: { label: "Undo" } })?.action, undefined);
  assert.equal(toTronToast("message", "x", { action: { label: " ", onPress: () => {} } })?.action, undefined);
});

test("no duration the facade passes is one Tron's store throws on", () => {
  for (const duration of [undefined, 0, -1, Number.NaN, Number.NEGATIVE_INFINITY, Infinity, 1, 4000]) {
    assert.ok(tronAcceptsDuration(safeDuration(duration)), String(duration));
    for (const kind of ["message", "success", "error", "info", "warning"] as const) {
      assert.ok(tronAcceptsDuration(toTronToast(kind, "x", { duration })?.duration));
    }
  }
  assert.equal(safeDuration(Infinity), Infinity);
  assert.equal(safeDuration(0), undefined);
});

test("a title that is not text shows nothing", () => {
  assert.equal(toTronToast("error", new Error("boom")), null);
  assert.equal(toTronToast("error", undefined), null);
  assert.equal(toTronToast("error", "   "), null);
  assert.equal(toTronToast("error", { type: "div" }), null);
  assert.equal(toTronToast("info", 3)?.title, "3");
  assert.equal(toTronToast("info", "  Saved  ")?.title, "Saved");
});

test("description and id pass through; a blank description does not", () => {
  const tron = toTronToast("success", "Saved", { description: "Your changes are live.", id: "save" });
  assert.equal(tron?.description, "Your changes are live.");
  assert.equal(tron?.id, "save");
  assert.equal("description" in (toTronToast("success", "Saved", { description: " " }) ?? {}), false);
});

test("toast() and its methods reach the store and return the id", () => {
  const store = recorder();
  const toast = createToast(store);
  assert.equal(toast("Hello"), "toast-1");
  assert.equal(toast.success("Saved", { id: "save" }), "save");
  toast.error("Failed");
  toast.info("FYI");
  toast.warning("Careful");
  toast.message("Plain");
  assert.deepEqual(store.shown.map((t) => `${t.tone}:${t.title}`), [
    "neutral:Hello", "success:Saved", "danger:Failed", "info:FYI", "neutral:Careful", "neutral:Plain",
  ]);
});

test("dismiss passes the id, or none for all", () => {
  const store = recorder();
  const toast = createToast(store);
  toast.dismiss("save");
  toast.dismiss();
  assert.deepEqual(store.dismissed, ["save", undefined]);
});

test("a throwing store never breaks the caller", () => {
  const toast = createToast({
    show() {
      throw new RangeError("Toast duration must be positive");
    },
    dismiss() {
      throw new Error("gone");
    },
  });
  assert.equal(toast.error("Failed"), "");
  assert.doesNotThrow(() => toast.dismiss());
});

test("an unshowable title returns an empty id and never reaches the store", () => {
  const store = recorder();
  const toast = createToast(store);
  assert.equal(toast.error(new Error("boom")), "");
  assert.equal(store.shown.length, 0);
});
