import { test } from "node:test";
import assert from "node:assert/strict";
import { createShareEventSheetStore } from "./share-event-sheet-store.ts";

const ana = { id: "1", authId: "a1", username: "ana", name: "Ana", avatar: "" };
const bo = { id: "2", authId: "a2", username: "bo", name: "Bo", avatar: "" };

test("two share sheets keep separate searches, picks and send flags", () => {
  const first = createShareEventSheetStore();
  const second = createShareEventSheetStore();
  first.getState().setQuery("an");
  first.getState().setResults([ana]);
  first.getState().toggleSelected(ana);
  first.getState().setSendingTo("1");
  const s = second.getState();
  assert.deepEqual([s.query, s.results, s.selected.size, s.sendingTo, s.inviting], ["", [], 0, null, false]);
});

test("toggling a member adds then removes them without touching others", () => {
  const store = createShareEventSheetStore();
  store.getState().toggleSelected(ana);
  store.getState().toggleSelected(bo);
  const picked = store.getState().selected;
  store.getState().toggleSelected(ana);
  assert.deepEqual([...store.getState().selected.keys()], ["2"]);
  assert.notEqual(store.getState().selected, picked);
});

test("closing clears query, results and picks but not an in-flight invite", () => {
  const store = createShareEventSheetStore();
  store.getState().setQuery("an");
  store.getState().setResults([ana]);
  store.getState().toggleSelected(ana);
  store.getState().setInviting(true);
  store.getState().clearDraft();
  const s = store.getState();
  assert.deepEqual([s.query, s.results, s.selected.size, s.inviting], ["", [], 0, true]);
});
