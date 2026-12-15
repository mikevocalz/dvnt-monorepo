/**
 * node --test packages/app/features/game-night/components/instance-stores.test.ts
 *
 * Game Night components mount several times on one screen (hands, timers,
 * reaction docks and overlays, table labels, chat panels). Each mount must get
 * its own store; these tests prove two instances never share state.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import {
  createCardSelectionStore,
  createFlagStore,
  createKlipyPickerStore,
  createLeaderboardStore,
  createReactionOverlayStore,
  createRoomChatStore,
  createTickStore,
  toggleCardSelection,
  useInstanceStore,
} from "./instance-stores.ts";

test("flag stores are independent", () => {
  const a = createFlagStore();
  const b = createFlagStore();
  a.getState().setValue(true);
  assert.equal(a.getState().value, true);
  assert.equal(b.getState().value, false);
});

test("countdown ticks are independent", () => {
  const a = createTickStore();
  const b = createTickStore();
  a.getState().bump();
  a.getState().bump();
  assert.equal(a.getState().tick, 2);
  assert.equal(b.getState().tick, 0);
});

test("card selection keeps tap order, caps at pick and toggles off", () => {
  assert.deepEqual(toggleCardSelection([], "a", 2), ["a"]);
  assert.deepEqual(toggleCardSelection(["a"], "b", 2), ["a", "b"]);
  assert.deepEqual(toggleCardSelection(["a", "b"], "c", 2), ["a", "b"]);
  assert.deepEqual(toggleCardSelection(["a", "b"], "a", 2), ["b"]);
});

test("two hands keep separate selections", () => {
  const a = createCardSelectionStore();
  const b = createCardSelectionStore();
  a.getState().toggle("card-1", 1);
  b.getState().toggle("card-2", 1);
  assert.deepEqual(a.getState().selected, ["card-1"]);
  assert.deepEqual(b.getState().selected, ["card-2"]);
  a.getState().clear();
  assert.deepEqual(a.getState().selected, []);
  assert.deepEqual(b.getState().selected, ["card-2"]);
});

test("two leaderboards keep separate results", () => {
  const a = createLeaderboardStore();
  const b = createLeaderboardStore();
  a.getState().setError("Couldn't load standings.");
  assert.equal(a.getState().error, "Couldn't load standings.");
  assert.equal(b.getState().error, null);
  assert.equal(b.getState().board, null);
});

test("klipy pickers keep separate queries and results", () => {
  const a = createKlipyPickerStore();
  const b = createKlipyPickerStore();
  assert.equal(a.getState().loading, true, "a picker starts loading");
  a.getState().setQuery("party");
  a.getState().setResults([], true);
  assert.equal(a.getState().query, "party");
  assert.equal(a.getState().loading, false);
  assert.equal(a.getState().isFallback, true);
  assert.equal(b.getState().query, "");
  assert.equal(b.getState().loading, true);
  assert.equal(b.getState().isFallback, false);
});

test("reaction overlays cap visible events and stay independent", () => {
  const a = createReactionOverlayStore<{ id: string }>(2);
  const b = createReactionOverlayStore<{ id: string }>(2);
  a.getState().push({ id: "1" });
  a.getState().push({ id: "2" });
  a.getState().push({ id: "3" });
  assert.deepEqual(
    a.getState().events.map((e) => e.id),
    ["2", "3"],
  );
  a.getState().remove("2");
  assert.deepEqual(
    a.getState().events.map((e) => e.id),
    ["3"],
  );
  assert.deepEqual(b.getState().events, []);
});

test("chat panels keep separate rows, drafts and open state", () => {
  const a = createRoomChatStore<{ id: number }>();
  const b = createRoomChatStore<{ id: number }>();
  a.getState().setOpen(true);
  a.getState().setInput("hi");
  a.getState().setRows([{ id: 1 }]);
  a.getState().setRows((prev) => [...prev, { id: 2 }]);
  a.getState().setShowGifs((v) => !v);
  assert.deepEqual(a.getState().rows, [{ id: 1 }, { id: 2 }]);
  assert.equal(a.getState().showGifs, true);
  assert.equal(b.getState().open, false);
  assert.equal(b.getState().input, "");
  assert.deepEqual(b.getState().rows, []);
  assert.equal(b.getState().showGifs, false);
});

// ── useInstanceStore: one store per mounted component, kept across renders ──

const win = new Window({ url: "http://localhost/" });
for (const k of ["window", "document", "HTMLElement", "Node", "navigator"]) {
  Object.defineProperty(globalThis, k, {
    value: k === "window" ? win : (win as any)[k],
    configurable: true,
    writable: true,
  });
}
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useStore } = await import("zustand");

const seen: Record<string, Set<unknown>> = { a: new Set(), b: new Set() };
const stores: Record<string, ReturnType<typeof createFlagStore>> = {};
function Flag({ name }: { name: string }) {
  const store = useInstanceStore(createFlagStore);
  stores[name] = store;
  seen[name].add(store);
  const value = useStore(store, (s) => s.value);
  return React.createElement("span", { "data-flag": name }, String(value));
}

const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host as any);
const tree = () =>
  React.createElement(
    React.Fragment,
    null,
    React.createElement(Flag, { name: "a" }),
    React.createElement(Flag, { name: "b" }),
  );
const text = (name: string) =>
  document.querySelector(`[data-flag="${name}"]`)?.textContent;

test("useInstanceStore gives each mount its own store for its lifetime", () => {
  React.act(() => root.render(tree()));
  React.act(() => stores.a.getState().setValue(true));
  React.act(() => root.render(tree()));
  assert.equal(text("a"), "true");
  assert.equal(text("b"), "false", "the other mount is untouched");
  assert.equal(seen.a.size, 1, "re-renders reuse the same store");
  assert.notEqual(stores.a, stores.b);
});

after(async () => {
  React.act(() => root.unmount());
  await win.happyDOM.close();
});
