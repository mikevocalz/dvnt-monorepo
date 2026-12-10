import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";
import { nativeRoomStageLayout } from "./native-stage-layout.ts";
import { COMPACT_CLAMP, holdsClamp, REGULAR_CLAMP } from "./tile-aspect.ts";

// Dimensions are the remaining stage rectangle, not the whole screen.
const stages = [
  { name: "small phone", width: 320, height: 290 },
  { name: "phone portrait", width: 390, height: 490 },
  { name: "short landscape", width: 667, height: 140 },
  { name: "notched landscape", width: 756, height: 170 },
  { name: "tablet portrait", width: 768, height: 740 },
  { name: "tablet landscape", width: 1024, height: 480 },
];
for (const stage of stages) {
  for (const count of [1, 2, 10, 20, 30]) {
    for (const hostCount of [1, 2].filter((n) => n <= count)) {
      test(`${stage.name}: ${count} participants, ${hostCount} hosts fit measured stage`, () => {
        const result = nativeRoomStageLayout(stage.width, stage.height, hostCount, count - hostCount);
        assert.ok(result.host.stage.height <= result.hostRegionHeight);
        assert.ok(result.host.stage.width <= result.hostRegionWidth);
        if (result.sideBySide) {
          assert.ok(result.hostRegionWidth + result.gap + result.crowdRegionWidth <= stage.width);
          assert.ok(result.crowdRegionHeight <= stage.height);
        } else {
          assert.ok(result.hostRegionHeight + result.gap + result.crowdRegionHeight <= stage.height);
        }
        assert.ok(result.tileWidth * result.crowdColumns + result.gap * (result.crowdColumns - 1) <= result.crowdRegionWidth - 24);
        if (count > hostCount) {
          assert.ok(result.tileWidth >= 96, "faces keep usable width");
          assert.ok(result.tileHeight >= (result.duo ? 64 : 96), "faces keep usable height");
          assert.ok(result.tileHeight <= result.crowdViewportHeight, "one complete row is visible");
          // A normal vertical scroll extent reaches the last tile's entire row.
          const rows = Math.ceil((count - hostCount) / result.crowdColumns);
          const contentHeight = rows * result.tileHeight + (rows - 1) * result.gap + (result.duo ? 0 : 8);
          const maxScroll = Math.max(0, contentHeight - result.crowdViewportHeight);
          const lastBottom = contentHeight - (result.duo ? 0 : 8) - maxScroll;
          assert.ok(lastBottom <= result.crowdViewportHeight);
          assert.ok(lastBottom - result.tileHeight >= 0, "last participant is fully reachable");
        }
      });
    }
  }
}

test("short landscape places focus beside the crowd", () => {
  assert.equal(nativeRoomStageLayout(667, 140, 1, 19).sideBySide, true);
  assert.equal(nativeRoomStageLayout(390, 490, 1, 19).sideBySide, false);
});

test("zero or invalid measurements never create negative or nonfinite boxes", () => {
  for (const [width, height] of [[0, 0], [4, 1], [-20, -30], [NaN, Infinity]]) {
    const result = nativeRoomStageLayout(width, height, 1, 19);
    for (const value of Object.values(result)) {
      if (typeof value === "number") assert.ok(Number.isFinite(value) && value >= 0);
    }
  }
});

// The real RoomStage, bundled with react-native and its media leaves replaced
// at the import boundary and rendered into happy-dom. Dependencies resolve
// from LYNK_PROBE_DEPS, then NODE_PATH or the repo, like the scripts/ harnesses.
const load = createRequire(import.meta.url);
const probeDeps = process.env.LYNK_PROBE_DEPS;
const dep = (name: string) => load(probeDeps ? load.resolve(name, { paths: [probeDeps] }) : name);

async function mountRoomStage() {
  const { Window } = dep("happy-dom");
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const React = dep("react");
  const { createRoot } = dep("react-dom/client");
  const scrollProps: Record<string, unknown>[] = [];
  const pagerRenders: string[] = [];
  (globalThis as any).__nativeStageProbe = { scrollProps, pagerRenders };
  const reactPath = (name: string) => (probeDeps ? load.resolve(name, { paths: [probeDeps] }) : load.resolve(name));
  const bundle = await dep("esbuild").build({
    entryPoints: [fileURLToPath(new URL("./RoomStage.tsx", import.meta.url))],
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    plugins: [{ name: "native-stage-boundaries", setup(build: any) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime)$/ }, ({ path }: any) => ({ path: reactPath(path), external: true }));
      build.onResolve({ filter: /^(react-native|react-native-safe-area-context|react-native-moq|lucide-react-native|\.\/VideoGrid)$/ }, ({ path }: any) => ({ path, namespace: "boundary" }));
      build.onLoad({ filter: /.*/, namespace: "boundary" }, ({ path }: any) => ({ loader: "jsx", contents: {
        "react-native": `
          import React from 'react';
          const probe = globalThis.__nativeStageProbe;
          export const View = ({ children, testID }) => <div data-testid={testID}>{children}</div>;
          export const Text = ({ children }) => <span>{children}</span>;
          export const Pressable = ({ children, onPress, accessibilityRole }) => <div role={accessibilityRole} onClick={onPress}>{children}</div>;
          export function ScrollView({ children, testID, ...props }) { probe.scrollProps.push({ testID, ...props }); return <div data-testid={testID}>{children}</div>; }
          export const StyleSheet = { create: (styles) => styles };
          export const useWindowDimensions = () => ({ width: 390, height: 844 });`,
        "react-native-safe-area-context": "export const useSafeAreaInsets = () => ({ top: 0, bottom: 0, left: 0, right: 0 });",
        "react-native-moq": "export const useVideoPlayer = () => { throw new Error('cameras are off in this fixture'); };",
        "lucide-react-native": "export const Users = () => null;",
        "./VideoGrid": `
          import React from 'react';
          export function VideoTile({ participant }) { return <div data-tile={participant.id}>{participant.user.username}</div>; }
          export function VideoGrid() { globalThis.__nativeStageProbe.pagerRenders.push('VideoGrid'); return null; }`,
      }[path as string] }));
    } }],
  });
  const module = { exports: {} as any };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(load, module, module.exports);
  const { RoomStage } = module.exports;
  const node = window.document.createElement("div");
  window.document.body.append(node);
  const root = createRoot(node);
  const render = (participants: any[]) => React.act(async () => root.render(React.createElement(RoomStage, {
    participants, activeSpeakers: new Set(), isHost: true, hostUserId: "host", stageHeight: 490,
  })));
  const close = async () => { await React.act(async () => root.unmount()); await window.happyDOM.close(); };
  return { node, render, close, scrollProps, pagerRenders };
}

const person = (id: string, role = "participant") => ({
  id, user: { id, username: id }, role, isLocal: id === "host", isCameraOn: false, isMicOn: true,
});

test("every attendee renders in one unvirtualized scroll list, and keyed rows survive reorders and joins", async () => {
  const stage = await mountRoomStage();
  try {
    for (const count of [1, 2, 3, 10, 30]) {
      const people = [person("host", "host"), ...Array.from({ length: count - 1 }, (_, i) => person(`guest-${i + 1}`))];
      await stage.render(people);
      const tiles = [...stage.node.querySelectorAll("[data-tile]")].map((tile: any) => tile.getAttribute("data-tile"));
      assert.deepEqual(new Set(tiles), new Set(people.map((p) => p.id)), `${count} people: one tile each`);
      assert.equal(tiles.length, count, `${count} people: no duplicates`);
      const list = stage.node.querySelector('[data-testid="lynk-native-participants"]');
      assert.equal(!!list, count > 1, `${count} people: attendees sit in the participant scroll list`);
      if (list) assert.equal(list.querySelectorAll("[data-tile]").length, count - 1, `${count} people: every attendee is in that one list`);
      assert.equal(stage.node.textContent.match(/Page \d|Next page|Previous page/), null, `${count} people: no page controls`);
    }
    assert.ok(stage.scrollProps.length > 0);
    for (const props of stage.scrollProps) assert.equal(props.removeClippedSubviews, false, "offscreen tiles stay attached while scrolling");
    assert.deepEqual(stage.pagerRenders, [], "the paginated VideoGrid is never used");

    // Reorder and grow the roster: each attendee keeps its DOM node (and so its media tile).
    const people = [person("host", "host"), ...Array.from({ length: 12 }, (_, i) => person(`guest-${i + 1}`))];
    await stage.render(people);
    const nodeFor = (id: string) => stage.node.querySelector(`[data-tile="${id}"]`);
    const before = new Map(people.map((p) => [p.id, nodeFor(p.id)]));
    await stage.render([people[0], ...people.slice(1).reverse(), person("late-joiner")]);
    // Compare identity as a boolean: an assertion diff of two DOM nodes would inspect all of happy-dom.
    for (const [id, node] of before) assert.ok(nodeFor(id) === node, `${id} keeps its tile across a reorder and a join`);
    assert.ok(nodeFor("late-joiner"), "the new attendee is added");
    await stage.render(people.filter((p) => p.id !== "guest-4"));
    assert.ok(nodeFor("guest-4") === null, "a person who left is removed");
    for (const [id, node] of before) if (id !== "guest-4") assert.ok(nodeFor(id) === node, `${id} stays put when someone else leaves`);
  } finally {
    await stage.close();
  }
});

test("duo equal regions never round beyond odd-sized containers", () => {
  for (const [width, height] of [[321, 291], [375, 489], [667, 141]]) {
    const result = nativeRoomStageLayout(width, height, 1, 1);
    assert.equal(result.host.stage.width, result.tileWidth);
    assert.equal(result.host.stage.height, result.tileHeight);
    if (result.sideBySide) {
      assert.ok(result.hostRegionWidth + result.gap + result.crowdRegionWidth <= width);
    } else {
      assert.ok(result.hostRegionHeight + result.gap + result.crowdRegionHeight <= height);
    }
  }
});

test("every host and crowd tile holds the stage's aspect clamp, both ways (WS-2)", () => {
  const sizes = [[320, 290], [366, 540], [390, 490], [390, 600], [430, 700], [667, 140], [756, 170], [768, 740], [768, 900], [1024, 480], [1024, 700], [1366, 900]];
  for (const [width, height] of sizes) {
    const clamp = width >= 700 ? REGULAR_CLAMP : COMPACT_CLAMP;
    for (const hostCount of [1, 2]) {
      for (const attendees of [0, 1, 6, 12, 48]) {
        const result = nativeRoomStageLayout(width, height, hostCount, attendees);
        const where = `${width}x${height}, ${hostCount} hosts, ${attendees} guests`;
        for (const tile of result.host.tiles) assert.ok(holdsClamp(tile, clamp), `${where}: host ${tile.width}x${tile.height}`);
        if (attendees > 0) {
          assert.ok(holdsClamp({ width: result.tileWidth, height: result.tileHeight }, clamp), `${where}: guest ${result.tileWidth}x${result.tileHeight}`);
        }
      }
    }
  }
});

test("phones draw portrait or square guests and hosts; tablets draw landscape ones", () => {
  const phone = nativeRoomStageLayout(390, 600, 1, 6);
  assert.ok(phone.tileHeight >= phone.tileWidth, `phone guest ${phone.tileWidth}x${phone.tileHeight}`);
  assert.ok(phone.host.tiles[0].height >= phone.host.tiles[0].width, "phone host is square or portrait");
  const phoneTwoHosts = nativeRoomStageLayout(390, 600, 2, 6);
  for (const tile of phoneTwoHosts.host.tiles) assert.ok(tile.height > tile.width, `phone co-host ${tile.width}x${tile.height}`);
  const tablet = nativeRoomStageLayout(768, 900, 2, 6);
  for (const tile of tablet.host.tiles) assert.ok(tile.width > tile.height, `tablet host ${tile.width}x${tile.height}`);
  assert.ok(tablet.tileWidth > tablet.tileHeight, `tablet guest ${tablet.tileWidth}x${tablet.tileHeight}`);
});

test("a short crowd area keeps clamped tiles in whole columns that the wrapping stage can hold", () => {
  for (const [width, height] of [[390, 300], [390, 330], [320, 290], [430, 360], [366, 420]]) {
    for (const guests of [3, 12, 48]) {
      const result = nativeRoomStageLayout(width, height, 1, guests);
      const where = `${width}x${height}, ${guests} guests`;
      const rowWidth = result.tileWidth * result.crowdColumns + result.gap * (result.crowdColumns - 1);
      const contentWidth = result.crowdRegionWidth - 24;
      assert.ok(rowWidth <= contentWidth, `${where}: ${result.crowdColumns} columns of ${result.tileWidth} fit ${contentWidth}`);
      // flexWrap puts as many tiles on a row as fit; crowdColumns must be that count.
      const wrapped = Math.floor((contentWidth + result.gap) / (result.tileWidth + result.gap));
      assert.equal(result.crowdColumns, wrapped, `${where}: layout says ${result.crowdColumns} columns, wrapping gives ${wrapped}`);
      assert.ok(result.tileHeight <= result.crowdViewportHeight, `${where}: one full row is visible`);
      assert.ok(holdsClamp({ width: result.tileWidth, height: result.tileHeight }, COMPACT_CLAMP), `${where}: ${result.tileWidth}x${result.tileHeight}`);
      assert.ok(result.tileWidth > 0 && result.tileHeight > 0, `${where}: tiles are not empty`);
    }
  }
});

