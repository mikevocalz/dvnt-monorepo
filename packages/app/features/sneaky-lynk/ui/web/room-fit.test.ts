import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { roomGalleryLayout } from "../guest-gallery-layout.ts";
import { COMPACT_CLAMP, holdsClamp, REGULAR_CLAMP } from "../tile-aspect.ts";
import { stageFloorClass } from "./room-fit.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const room = read("../../screens/room.web.tsx");
const header = read("./room-header.tsx");
const SHORT_LANDSCAPE = "[@media(max-height:500px)_and_(orientation:landscape)]";

interface Viewport { name: string; width: number; height: number; bottom?: number; side?: number }

/**
 * The room's vertical budget as its classes draw it: header (safe top + 8px +
 * a 44px row + 8px, or 4px on a short landscape), the stage section's vertical
 * padding (py-2, or py-1), and the dock (1px border + pt-1 + controls + safe
 * bottom + 8px). Controls are 44px whenever the height is 500px or less; the
 * status line sits under them, or beside them on a short landscape.
 */
function budget({ width, height, bottom = 0, side = 0 }: Viewport, tileCount: number) {
  const short = height <= 500;
  const landscape = short && width > height;
  const control = short ? 44 : width >= 640 ? 56 : width >= 360 ? 48 : 44;
  const head = 8 + 44 + (landscape ? 4 : 8);
  const dockRow = landscape ? Math.max(control, 32) : control + (width >= 640 ? 8 : 4) + 16;
  const dock = 1 + 4 + dockRow + bottom + 8;
  const stage = height - head - dock - (landscape ? 8 : 16);
  const floorClass = stageFloorClass(tileCount);
  const base = floorClass.includes("min-h-80") ? 320 : 160;
  const floor = landscape && floorClass.includes(`${SHORT_LANDSCAPE}:min-h-0`) ? 0 : base;
  return { stage, floor, stageWidth: width - 2 * Math.max(12, side) };
}

test("the room draws its short-landscape header, stage and dock from one orientation query", () => {
  assert.match(room, /\$\{stageFloorClass\(stageTiles\.length\)\}/, "the stage section takes its floor from stageFloorClass");
  assert.doesNotMatch(room, /"min-h-80" : "min-h-40"/, "no fixed stage floor bypasses the helper");
  assert.doesNotMatch(room + header, /max-height:500px\)_and_\(min-width:600px\)/, "a 568px landscape phone is not treated as portrait");
  for (const [name, source, utilities] of [
    ["header", header, [`${SHORT_LANDSCAPE}:pb-1`]],
    ["room", room, [`${SHORT_LANDSCAPE}:py-1`, `${SHORT_LANDSCAPE}:flex-row`, `${SHORT_LANDSCAPE}:max-w-[180px]`]],
  ] as const) {
    for (const utility of utilities) assert.ok(source.includes(utility), `${name} keeps ${utility}`);
  }
});

test("a seven-person room fits landscape phones down to 320px tall without scrolling", () => {
  const viewports: Viewport[] = [
    { name: "568x320", width: 568, height: 320 },
    { name: "667x375 notched", width: 667, height: 375, bottom: 21, side: 44 },
    { name: "844x390 notched", width: 844, height: 390, bottom: 21, side: 47 },
    { name: "844x390", width: 844, height: 390 },
  ];
  for (const viewport of viewports) {
    const { stage, floor, stageWidth } = budget(viewport, 7);
    assert.ok(floor <= stage, `${viewport.name}: stage floor ${floor}px must fit the ${stage}px left between header and dock`);
    const layout = roomGalleryLayout(stageWidth, stage, 6);
    assert.ok(layout.contentHeight + layout.footerHeight <= stage, `${viewport.name}: the gallery fits its stage`);
    assert.equal(layout.rows, 1, `${viewport.name}: guests page sideways in one row`);
    // Under 700 wide the stage is a phone stage, so tiles are portrait or
    // square (spec WS-2); a short row gives square tiles that still hold a
    // 44px control.
    const clamp = stageWidth >= 700 ? REGULAR_CLAMP : COMPACT_CLAMP;
    assert.ok(holdsClamp({ width: layout.tileWidth, height: layout.tileHeight }, clamp), `${viewport.name}: ${layout.tileWidth}x${layout.tileHeight} holds the stage's clamp`);
    assert.ok(layout.tileWidth >= 44 && layout.tileHeight >= 44, `${viewport.name}: guest tiles hold a 44px control, got ${layout.tileWidth}x${layout.tileHeight}`);
    assert.ok(layout.host.height >= 64, `${viewport.name}: the host keeps a visible picture, got ${layout.host.height}`);
  }
});

test("a landscape phone keeps the focused person at least 80px high in a seven- or 30-person room", () => {
  const viewports: Viewport[] = [
    { name: "667x375 notched", width: 667, height: 375, bottom: 21, side: 44 },
    { name: "844x390 notched", width: 844, height: 390, bottom: 21, side: 47 },
  ];
  for (const viewport of viewports) {
    const { stage, stageWidth } = budget(viewport, 30);
    for (const guests of [6, 29]) {
      const layout = roomGalleryLayout(stageWidth, stage, guests);
      assert.ok(layout.host.height >= 80, `${viewport.name}, ${guests} guests: focus is ${layout.host.height}px high`);
      assert.ok(layout.tileHeight >= 56, `${viewport.name}, ${guests} guests: guest tiles keep ${layout.tileHeight}px for a name and a 44px control`);
      assert.ok(layout.host.height + layout.gap + layout.guestHeight + layout.footerHeight <= stage, `${viewport.name}, ${guests} guests: the stage still fits`);
    }
  }
});

test("portrait and tall viewports keep the stage floor, so notices scroll the content instead of crushing tiles", () => {
  for (const viewport of [{ name: "320x480", width: 320, height: 480 }, { name: "390x844", width: 390, height: 844 }, { name: "1024x768", width: 1024, height: 768 }]) {
    assert.equal(budget(viewport, 7).floor, 320, viewport.name);
    assert.equal(budget(viewport, 2).floor, 160, viewport.name);
  }
});
