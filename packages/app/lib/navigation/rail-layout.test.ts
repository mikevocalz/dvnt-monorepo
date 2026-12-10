import assert from "node:assert/strict";
import test from "node:test";
import { RAIL_SPACING } from "../theme/layout.ts";
import { RAIL_MIN_TARGET, railLayout } from "./rail-layout.ts";

const WINDOWS: [string, number, { top: number; bottom: number }][] = [
  ["iPad portrait", 1366, { top: 24, bottom: 20 }],
  ["iPad landscape", 1024, { top: 24, bottom: 20 }],
  ["Android tablet", 960, { top: 24, bottom: 0 }],
  ["foldable cover", 800, { top: 32, bottom: 16 }],
  ["foldable cover, gesture nav off", 800, { top: 32, bottom: 48 }],
  ["short landscape cover", 360, { top: 24, bottom: 0 }],
  ["no insets", 700, { top: 0, bottom: 0 }],
];

test("rail spacing is the navigation spec", () => {
  assert.deepEqual(RAIL_SPACING, { top: 20, menuBottom: 20, primaryGroupGap: 40 });
});

test("Menu's bottom edge is exactly 20 above the safe-area bottom", () => {
  for (const [name, height, insets] of WINDOWS) {
    const { menu } = railLayout(height, insets, 4);
    assert.ok(menu, name);
    assert.equal(height - insets.bottom - menu.bottom, 20, name);
  }
});

test("exactly 40 of clear space separates Menu from the last primary item", () => {
  for (const [name, height, insets] of WINDOWS) {
    for (const count of [1, 4, 5]) {
      const { menu, items, primary } = railLayout(height, insets, count);
      assert.ok(menu, name);
      const last = items.at(-1);
      assert.ok(last, name);
      assert.equal(menu.top - last.bottom, 40, `${name}, ${count} items`);
      assert.equal(menu.top - primary.bottom, 40, `${name}, ${count} items`);
    }
  }
});

test("the first control starts 20 below the safe-area top", () => {
  for (const [name, height, insets] of WINDOWS) {
    const { create } = railLayout(height, insets, 4);
    assert.ok(create, name);
    assert.equal(create.top - insets.top, 20, name);
  }
});

test("every target is at least 44 tall and none overlap", () => {
  for (const [name, height, insets] of WINDOWS) {
    const layout = railLayout(height, insets, 4);
    const boxes = [layout.create, ...layout.items, layout.menu].filter((b) => b !== null);
    for (const b of boxes) assert.ok(b.height >= RAIL_MIN_TARGET, name);
    for (let i = 1; i < layout.items.length; i += 1) {
      assert.ok(layout.items[i]!.top >= layout.items[i - 1]!.bottom, name);
    }
    if (!layout.scrolls) {
      assert.ok(layout.items[0]!.top >= layout.create!.bottom, `${name}: items under Create`);
    }
  }
});

test("a window too short for the group scrolls it instead of breaking the spacing", () => {
  const layout = railLayout(360, { top: 24, bottom: 0 }, 4);
  assert.equal(layout.scrolls, true);
  assert.ok(layout.primary.height > 0);
  assert.ok(layout.primary.top >= layout.create!.bottom, "the scroll region stays below Create");
  assert.equal(layout.menu!.top - layout.primary.bottom, 40);
  assert.equal(railLayout(1024, { top: 24, bottom: 20 }, 4).scrolls, false);
});

test("without a drawer there is no Menu, and the group sits where Menu's foot would be", () => {
  const layout = railLayout(1024, { top: 24, bottom: 20 }, 2, { hasMenu: false });
  assert.equal(layout.menu, null);
  assert.equal(1024 - 20 - layout.items.at(-1)!.bottom, 20);
});
