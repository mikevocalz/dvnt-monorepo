import assert from "node:assert/strict";
import { test } from "node:test";

import {
  INITIAL_CONFIRM_STATE,
  PRESENT_NEXT_DELAY_MS,
  enqueue,
  normalizeConfirm,
  promote,
  settle,
} from "./confirm-model.ts";
import { createConfirmController } from "./confirm-store.ts";

const ask = { title: "Delete this post?", message: "This can't be undone.", confirmLabel: "Delete post", destructive: true };

/** A scheduler that runs timers only when the test says so. */
function manualClock() {
  const pending: { run: () => void; ms: number }[] = [];
  return {
    pending,
    set(run: () => void, ms: number) {
      pending.push({ run, ms });
      return pending.length;
    },
    flush() {
      for (const timer of pending.splice(0)) timer.run();
    },
  };
}

test("a request is normalized into what the dialog shows", () => {
  assert.deepEqual(normalizeConfirm(ask, 7), {
    id: 7,
    title: "Delete this post?",
    message: "This can't be undone.",
    confirmLabel: "Delete post",
    cancelLabel: "Cancel",
    destructive: true,
  });
});

test("a blank confirm label never reaches Tron, which throws on one", () => {
  for (const confirmLabel of ["", "   "]) {
    const request = normalizeConfirm({ title: "Leave?", confirmLabel }, 1);
    assert.equal(request.confirmLabel, "Confirm");
    assert.notEqual(request.confirmLabel.trim(), "");
  }
  assert.equal(normalizeConfirm({ title: " ", confirmLabel: "Leave" }, 1).title, "Are you sure?");
  assert.equal("message" in normalizeConfirm({ title: "Leave?", confirmLabel: "Leave", message: " " }, 1), false);
  assert.equal(normalizeConfirm({ title: "Leave?", confirmLabel: "Leave" }, 1).destructive, false);
});

test("the first request shows at once; a second waits its turn", () => {
  const first = enqueue(INITIAL_CONFIRM_STATE, ask);
  assert.equal(first.state.current?.id, 1);
  assert.equal(first.state.last?.id, 1);
  const second = enqueue(first.state, { title: "Leave?", confirmLabel: "Leave" });
  assert.equal(second.state.current?.id, 1, "the dialog on screen is not replaced");
  assert.deepEqual(second.state.queue.map((r) => r.id), [2]);
});

test("closing goes through a closed state before the next dialog presents", () => {
  let state = enqueue(INITIAL_CONFIRM_STATE, ask).state;
  state = enqueue(state, { title: "Leave?", confirmLabel: "Leave" }).state;
  state = settle(state, 1);
  assert.equal(state.current, null);
  assert.equal(state.settling, true);
  assert.equal(state.last?.id, 1, "the closing dialog keeps its text");
  state = promote(state);
  assert.equal(state.current?.id, 2);
  assert.equal(state.settling, false);
  assert.deepEqual(state.queue, []);
});

test("a request made while the previous dialog is closing queues instead of cutting in", () => {
  let state = enqueue(INITIAL_CONFIRM_STATE, ask).state;
  state = enqueue(state, { title: "Second?", confirmLabel: "Yes" }).state;
  state = settle(state, 1);
  state = enqueue(state, { title: "Third?", confirmLabel: "Yes" }).state;
  assert.equal(state.current, null);
  assert.deepEqual(state.queue.map((r) => r.title), ["Second?", "Third?"]);
});

test("a stale answer changes nothing", () => {
  const state = enqueue(INITIAL_CONFIRM_STATE, ask).state;
  assert.equal(settle(state, 99), state);
  const closed = settle(state, 1);
  assert.equal(settle(closed, 1), closed);
  assert.equal(closed.settling, true, "the dismissal is waited out even with nothing queued");
});

test("confirm() resolves true on confirm and false on cancel", async () => {
  const clock = manualClock();
  const controller = createConfirmController(clock);
  const yes = controller.confirm(ask);
  controller.answer(controller.store.getState().current!.id, true);
  assert.equal(await yes, true);
  clock.flush();

  const no = controller.confirm(ask);
  controller.answer(controller.store.getState().current!.id, false);
  assert.equal(await no, false);
  assert.equal(controller.store.getState().current, null);
});

test("answering twice resolves once, with the first answer", async () => {
  const controller = createConfirmController(manualClock());
  const pending = controller.confirm(ask);
  const id = controller.store.getState().current!.id;
  controller.answer(id, true);
  controller.answer(id, false);
  assert.equal(await pending, true);
});

test("two questions are asked one after the other, each with its own answer", async () => {
  const clock = manualClock();
  const controller = createConfirmController(clock);
  const first = controller.confirm({ title: "First?", confirmLabel: "Yes" });
  const second = controller.confirm({ title: "Second?", confirmLabel: "Yes" });

  assert.equal(controller.store.getState().current?.title, "First?");
  controller.answer(controller.store.getState().current!.id, false);
  assert.equal(await first, false);

  assert.equal(controller.store.getState().current, null, "closed while the first dismisses");
  assert.deepEqual(clock.pending.map((t) => t.ms), [PRESENT_NEXT_DELAY_MS]);
  clock.flush();

  assert.equal(controller.store.getState().current?.title, "Second?");
  controller.answer(controller.store.getState().current!.id, true);
  assert.equal(await second, true);
});

test("a second question asked the moment the first is answered waits for the dismissal", async () => {
  // Delete account asks twice in a row: `await confirm(a)` then `confirm(b)`.
  const clock = manualClock();
  const controller = createConfirmController(clock);
  const first = controller.confirm({ title: "Delete account?", confirmLabel: "Continue" });
  controller.answer(controller.store.getState().current!.id, true);
  assert.equal(await first, true);

  const second = controller.confirm({ title: "This cannot be undone", confirmLabel: "Delete" });
  assert.equal(controller.store.getState().current, null, "not presented over a dismissing alert");
  clock.flush();
  assert.equal(controller.store.getState().current?.title, "This cannot be undone");
  controller.answer(controller.store.getState().current!.id, false);
  assert.equal(await second, false);
});

test("the answer to the first question cannot settle the second", async () => {
  const clock = manualClock();
  const controller = createConfirmController(clock);
  void controller.confirm({ title: "First?", confirmLabel: "Yes" });
  const second = controller.confirm({ title: "Second?", confirmLabel: "Yes" });
  const firstId = controller.store.getState().current!.id;
  controller.answer(firstId, true);
  clock.flush();
  controller.answer(firstId, true);
  assert.equal(controller.store.getState().current?.title, "Second?", "still waiting for its own answer");
  controller.answer(controller.store.getState().current!.id, false);
  assert.equal(await second, false);
});
