import assert from "node:assert/strict";
import test from "node:test";
import { railSelection } from "./rail-selection.ts";

const tabs = {
  key: "tabs-original",
  index: 0,
  routes: [
    { name: "index" },
    {
      name: "events",
      state: { key: "events-stack", index: 1, routes: [{ name: "index" }, { name: "detail" }] },
    },
    { name: "create" },
    { name: "activity" },
    { name: "profile" },
  ],
};
const protectedStack = {
  key: "protected",
  index: 1,
  routes: [{ name: "(tabs)", state: tabs }, { name: "search" }],
};
const root = { key: "root", index: 0, routes: [{ name: "(protected)", state: protectedStack }] };

test("selecting a tab pops what was pushed over the tabs and jumps on the SAME tab navigator", () => {
  assert.deepEqual(railSelection(root, "events"), [
    { type: "POP", target: "protected", payload: { count: 1 } },
    { type: "JUMP_TO", target: "tabs-original", payload: { name: "events" } },
  ]);
});

test("returning to the tab already in front only pops, so its nested history survives", () => {
  assert.deepEqual(railSelection(root, "index"), [
    { type: "POP", target: "protected", payload: { count: 1 } },
  ]);
});

test("selecting the current tab again does nothing", () => {
  const onTabs = { ...root, routes: [{ name: "(protected)", state: { ...protectedStack, index: 0 } }] };
  assert.deepEqual(railSelection(onTabs, "index"), []);
});

test("no action ever targets a route by href, which would rebuild the tab", () => {
  for (const name of ["index", "events", "activity", "profile"]) {
    for (const action of railSelection(root, name) ?? []) {
      assert.ok(action.type === "POP" || action.type === "JUMP_TO");
      assert.ok(["protected", "tabs-original"].includes(action.target));
    }
  }
});

test("the public group resolves the same way", () => {
  const publicRoot = {
    key: "root",
    index: 0,
    routes: [{ name: "(public)", state: { key: "public", index: 0, routes: [{ name: "(tabs)", state: tabs }] } }],
  };
  assert.deepEqual(railSelection(publicRoot, "events"), [
    { type: "JUMP_TO", target: "tabs-original", payload: { name: "events" } },
  ]);
});

test("without a mounted tab navigator there is nothing to target", () => {
  assert.equal(railSelection({ key: "root", index: 0, routes: [{ name: "(auth)" }] }, "events"), undefined);
  const unhydrated = { key: "root", index: 0, routes: [{ name: "(tabs)" }] };
  assert.equal(railSelection(unhydrated, "events"), undefined);
});
