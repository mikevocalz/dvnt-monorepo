import { test } from "node:test";
import assert from "node:assert/strict";
import { createWeatherModuleStore } from "./weather-module-store.ts";

test("each weather module expands one day at a time and collapses on a second tap", () => {
  const first = createWeatherModuleStore();
  const second = createWeatherModuleStore();
  first.getState().toggleExpanded(2);
  assert.equal(first.getState().expandedIndex, 2);
  assert.equal(second.getState().expandedIndex, null);
  first.getState().toggleExpanded(4);
  assert.equal(first.getState().expandedIndex, 4);
  first.getState().toggleExpanded(4);
  assert.equal(first.getState().expandedIndex, null);
});
