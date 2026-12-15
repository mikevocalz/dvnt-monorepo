/**
 * node --test packages/app/features/sneaky-lynk/ui/room-layout.test.ts
 *
 * The WS-3b accept matrix: every view at 2, 3, 7, 12, 25 and 50 people on the
 * stage boxes of a 390 x 844 phone, a 1024 x 768 window and a 1440 x 900
 * window, plus the two docked-panel boxes (docs/lynk/one-room/07-handoff.md
 * section 3). Each case asserts every box against the stage and its tier's
 * clamp; the fixture tables then pin the exact sizes.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  COMPACT_CLAMP,
  GAP,
  PAGE_BAND,
  PHONE_DECODE_CAP,
  REGULAR_CLAMP,
  VIEW_LABELS,
  clampFor,
  layoutRoom,
  resolveView,
  tierFor,
  type AspectClamp,
  type Box,
  type LayoutInput,
  type LayoutOutput,
  type LayoutPerson,
  type LayoutViewer,
  type Size,
  type ViewName,
} from "./room-layout.ts";
import { orderPeople, stableOrder, type OrderPerson } from "./room-order.ts";

const PHONE: Size = { width: 366, height: 619 };
const TABLET: Size = { width: 976, height: 616 };
const DESKTOP: Size = { width: 1392, height: 748 };
const TABLET_DOCKED: Size = { width: 616, height: 616 };
const DESKTOP_DOCKED: Size = { width: 1032, height: 748 };
const WIDE: Size = { width: 1872, height: 928 };

const SPEC_STAGES = { phone: PHONE, tablet: TABLET, desktop: DESKTOP } as const;
const DOCKED_STAGES = { "tablet docked": TABLET_DOCKED, "desktop docked": DESKTOP_DOCKED } as const;
const COUNTS = [2, 3, 7, 12, 25, 50] as const;
const VIEWS: readonly ViewName[] = ["stage", "speaker", "grid"];

interface RoomOptions {
  readonly hosts?: 1 | 2;
  readonly selfRole?: "host" | "guest";
  readonly cameraOff?: readonly string[];
}

/** `count` people: hosts first, guests g1.., and you ("me") as the last guest unless you host. */
function room(count: number, options: RoomOptions = {}): LayoutPerson[] {
  const selfHosts = options.selfRole === "host";
  const hosts = Math.min(options.hosts ?? 1, selfHosts ? count : count - 1);
  const off = new Set(options.cameraOff ?? []);
  const people: LayoutPerson[] = [];
  for (let i = 0; i < hosts; i++) {
    const id = selfHosts && i === 0 ? "me" : `host${i + 1}`;
    people.push({ id, role: i === 0 ? "host" : "co-host", hasVideo: !off.has(id) });
  }
  let guest = 1;
  while (people.length < count) {
    const last = people.length === count - 1 && !selfHosts;
    const id = last ? "me" : `g${guest++}`;
    people.push({ id, role: "guest", hasVideo: !off.has(id) });
  }
  return people;
}

const VIEWER: LayoutViewer = {
  selfId: "me",
  pins: [],
  hideSelf: false,
  hideNoVideo: false,
  density: "default",
  page: 0,
};

function input(stage: Size, people: readonly LayoutPerson[], view: ViewName, extra: Partial<LayoutInput> = {}): LayoutInput {
  return {
    stage,
    people,
    view,
    viewer: VIEWER,
    spotlight: [],
    platform: stage.width < 700 ? "phone" : "web",
    mainSpeakerId: null,
    chipSpeakerId: null,
    ...extra,
  };
}

const inClamp = (size: Size, clamp: AspectClamp) =>
  size.width * clamp.min.h >= size.height * clamp.min.w && size.width * clamp.max.h <= size.height * clamp.max.w;

const apart = (a: Box, b: Box) =>
  a.x + a.width + GAP <= b.x ||
  b.x + b.width + GAP <= a.x ||
  a.y + a.height + GAP <= b.y ||
  b.y + b.height + GAP <= a.y;

const insideOf = (inner: Box, outer: Box) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

const sizeOf = (box: Size) => `${box.width} x ${box.height}`;

/** Every rule 07-handoff section 3 asks of every box. */
function assertSound(out: LayoutOutput, stage: Size, label: string): void {
  const frame: Box = { x: 0, y: 0, ...stage };
  const clamp = clampFor(out.tier);
  assert.ok(out.tiles.length > 0, `${label}: no tiles`);
  for (const tile of out.tiles) {
    const name = `${label}: ${tile.id} ${tile.role} ${sizeOf(tile)} at ${tile.x},${tile.y}`;
    assert.ok(tile.width > 0 && tile.height > 0, `${name} is empty`);
    assert.ok(Number.isInteger(tile.x) && Number.isInteger(tile.y), `${name} is off the pixel grid`);
    assert.ok(insideOf(tile, frame), `${name} leaves the ${sizeOf(stage)} stage`);
    assert.ok(inClamp(tile, clamp), `${name} breaks the ${out.tier} clamp`);
  }
  const placed = out.tiles.filter((t) => t.role !== "self-float");
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      assert.ok(apart(placed[i]!, placed[j]!), `${label}: ${placed[i]!.id} and ${placed[j]!.id} are closer than ${GAP}`);
    }
  }
  const float = out.tiles.find((t) => t.role === "self-float");
  if (float) {
    const host = out.tiles.find((t) => t.role === "main");
    assert.ok(host && insideOf(float, host), `${label}: the floating self tile is outside the other person's tile`);
  }
  if (out.pages) {
    assert.ok(out.pageBand, `${label}: paged without a page band`);
    for (const tile of out.tiles) {
      assert.ok(tile.y + tile.height + GAP <= out.pageBand.y, `${label}: ${tile.id} runs into the page band`);
    }
  }
  if (out.filmstrip) {
    const strip = out.filmstrip;
    assert.ok(insideOf(strip.box, frame), `${label}: filmstrip leaves the stage`);
    assert.ok(inClamp(strip.tile, clamp), `${label}: filmstrip tile ${sizeOf(strip.tile)} breaks the clamp`);
    for (const tile of out.tiles) assert.ok(apart(tile, strip.box), `${label}: main tile touches the filmstrip`);
    const visible = strip.items.slice(strip.first, strip.first + strip.visibleCount);
    for (const item of visible) {
      const left = item.x - strip.items[strip.first]!.x;
      assert.ok(left + strip.tile.width <= strip.box.width, `${label}: visible strip item at ${left} is cut off`);
    }
  }
  if (out.tier === "compact" && out.platform === "phone") {
    assert.ok(out.decode.length <= PHONE_DECODE_CAP, `${label}: ${out.decode.length} decodes`);
  }
  assert.ok(!out.decode.some((c) => c.id === "me"), `${label}: your own video is in the decode list`);
}

describe("accept matrix: every view, every count, every spec stage", () => {
  for (const [stageName, stage] of [...Object.entries(SPEC_STAGES), ...Object.entries(DOCKED_STAGES)]) {
    for (const view of VIEWS) {
      for (const count of COUNTS) {
        for (const hosts of [1, 2] as const) {
          for (const density of ["default", "more"] as const) {
            const label = `${view} ${stageName} ${count} people ${hosts} host(s) ${density}`;
            test(label, () => {
              const people = room(count, { hosts });
              const first = layoutRoom(input(stage, people, view, { viewer: { ...VIEWER, density } }));
              assertSound(first, stage, label);
              const pages = first.pages?.count ?? 1;
              for (let page = 1; page < pages; page++) {
                const out = layoutRoom(input(stage, people, view, { viewer: { ...VIEWER, density, page } }));
                assertSound(out, stage, `${label} page ${page + 1}`);
              }
            });
          }
        }
      }
    }
  }
  test("wide stage, 50 people, every view", () => {
    for (const view of VIEWS) assertSound(layoutRoom(input(WIDE, room(50, { hosts: 2 }), view)), WIDE, `${view} wide 50`);
  });
});

describe("tiers", () => {
  test("the stage box, never the viewport, decides the tier", () => {
    assert.equal(tierFor(PHONE), "compact");
    assert.equal(tierFor(TABLET_DOCKED), "compact");
    assert.equal(tierFor(TABLET), "regular");
    assert.equal(tierFor(DESKTOP), "regular");
    assert.equal(tierFor(DESKTOP_DOCKED), "regular");
    assert.equal(tierFor(WIDE), "wide");
    assert.equal(tierFor({ width: 1512, height: 928 }), "regular");
    assert.equal(tierFor({ width: 1700, height: 899 }), "regular");
  });
  test("compact keeps 3:4 to 1:1, regular and wide 4:3 to 16:9", () => {
    assert.equal(clampFor("compact"), COMPACT_CLAMP);
    assert.equal(clampFor("regular"), REGULAR_CLAMP);
    assert.equal(clampFor("wide"), REGULAR_CLAMP);
  });
  test("on-screen names are Hosts, Speaker and Grid", () => {
    assert.deepEqual(VIEW_LABELS, { stage: "Hosts", speaker: "Speaker", grid: "Grid" });
  });
});

/** Distinct tile sizes in a layout, plus the page count. */
function shape(out: LayoutOutput, role?: string): { sizes: string[]; pages: number } {
  const tiles = role ? out.tiles.filter((t) => t.role === role) : out.tiles;
  return { sizes: [...new Set(tiles.map(sizeOf))], pages: out.pages?.count ?? 1 };
}

describe("Grid fixtures (07-handoff section 3)", () => {
  const cases: ReadonlyArray<readonly [Size, number, "default" | "more", string, number]> = [
    [PHONE, 3, "default", "179 x 238", 1],
    [PHONE, 5, "default", "179 x 201", 1],
    [PHONE, 7, "default", "148 x 148", 1],
    [PHONE, 12, "default", "135 x 135", 2],
    [PHONE, 12, "more", "116 x 148", 1],
    [PHONE, 25, "default", "135 x 135", 4],
    [PHONE, 25, "more", "116 x 135", 3],
    [PHONE, 50, "default", "135 x 135", 7],
    [PHONE, 50, "more", "116 x 135", 5],
    [TABLET, 3, "default", "484 x 304", 1],
    [TABLET, 7, "default", "320 x 200", 1],
    [TABLET, 12, "default", "238 x 178", 1],
    [TABLET, 25, "default", "238 x 135", 2],
    [TABLET, 50, "default", "238 x 135", 4],
    [TABLET, 50, "more", "188 x 135", 3],
    [DESKTOP, 3, "default", "657 x 370", 1],
    [DESKTOP, 7, "default", "433 x 244", 1],
    [DESKTOP, 12, "default", "342 x 244", 1],
    [DESKTOP, 25, "default", "254 x 143", 1],
    [DESKTOP, 50, "default", "234 x 132", 2],
    [TABLET_DOCKED, 3, "default", "304 x 304", 1],
    [TABLET_DOCKED, 7, "default", "200 x 200", 1],
    [TABLET_DOCKED, 50, "default", "182 x 182", 6],
    [TABLET_DOCKED, 50, "more", "135 x 135", 4],
    [DESKTOP_DOCKED, 50, "default", "200 x 132", 2],
    [WIDE, 50, "default", "200 x 148", 1],
  ];
  for (const [stage, count, density, size, pages] of cases) {
    test(`${sizeOf(stage)}, ${count} people, ${density}: ${size}, ${pages} page(s)`, () => {
      const out = layoutRoom(input(stage, room(count), "grid", { viewer: { ...VIEWER, density } }));
      assert.equal(out.mode, "grid");
      assert.deepEqual(shape(out), { sizes: [size], pages });
    });
  }
  test("a wide stage never shows page controls at 50", () => {
    const out = layoutRoom(input(WIDE, room(50), "grid"));
    assert.equal(out.pages, null);
    assert.equal(out.pageBand, null);
    assert.equal(out.tiles.length, 50);
  });
  test("the page band takes 52 from the bottom of the stage", () => {
    const out = layoutRoom(input(PHONE, room(12), "grid"));
    assert.equal(PAGE_BAND, 52);
    assert.deepEqual(out.pageBand, { x: 0, y: PHONE.height - 44, width: PHONE.width, height: 44 });
  });
});

describe("Speaker fixtures", () => {
  const cases: ReadonlyArray<readonly [Size, string, string]> = [
    [PHONE, "366 x 488", "72 x 96"],
    [TABLET_DOCKED, "512 x 512", "72 x 96"],
    [TABLET, "910 x 512", "128 x 96"],
    [DESKTOP, "1116 x 628", "150 x 112"],
    [DESKTOP_DOCKED, "1032 x 628", "150 x 112"],
    [WIDE, "1436 x 808", "150 x 112"],
  ];
  for (const [stage, main, strip] of cases) {
    for (const count of [3, 7, 12, 25, 50]) {
      test(`${sizeOf(stage)} at ${count}: main ${main}, filmstrip ${strip}`, () => {
        const out = layoutRoom(input(stage, room(count), "speaker"));
        assert.deepEqual(shape(out, "main").sizes, [main]);
        assert.equal(out.tiles.find((t) => t.role === "main")?.radius, "xl");
        assert.equal(sizeOf(out.filmstrip!.tile), strip);
      });
    }
  }
  test("the filmstrip lists hosts first, you last, then See everyone", () => {
    const out = layoutRoom(input(PHONE, room(7, { hosts: 2 }), "speaker"));
    const ids = out.filmstrip!.items.map((i) => (i.kind === "person" ? i.id : "see-everyone"));
    assert.deepEqual(ids, ["host1", "host2", "g1", "g2", "g3", "g4", "me", "see-everyone"]);
  });
  test("before anyone speaks the main tile is the host, and you are never on it", () => {
    const out = layoutRoom(input(PHONE, room(7, { selfRole: "host", hosts: 2 }), "speaker", { mainSpeakerId: "me" }));
    assert.equal(out.tiles[0]!.id, "host2");
  });
  test("a pin holds the main tile; the latest pin wins", () => {
    const viewer = { ...VIEWER, pins: ["g2", "g4"] };
    const out = layoutRoom(input(PHONE, room(7), "speaker", { viewer, mainSpeakerId: "g1" }));
    assert.equal(out.tiles[0]!.id, "g4");
  });
  test("the main person's strip tile stays put and shows their avatar", () => {
    const a = layoutRoom(input(PHONE, room(7), "speaker", { mainSpeakerId: "g1" }));
    const b = layoutRoom(input(PHONE, room(7), "speaker", { mainSpeakerId: "g3" }));
    const strip = (out: LayoutOutput) => out.filmstrip!.items.map((i) => [i.kind === "person" ? i.id : "", i.x]);
    assert.deepEqual(strip(a), strip(b));
    const avatar = (out: LayoutOutput) =>
      out.filmstrip!.items.filter((i) => i.kind === "person" && i.showsAvatar).map((i) => (i.kind === "person" ? i.id : ""));
    assert.deepEqual(avatar(a), ["g1"]);
    assert.deepEqual(avatar(b), ["g3"]);
  });
});

describe("Hosts view fixtures", () => {
  const twoHostRow: ReadonlyArray<readonly [Size, string]> = [
    [PHONE, "179 x 238"],
    [TABLET, "410 x 307"],
    [DESKTOP, "664 x 374"],
    [DESKTOP_DOCKED, "512 x 288"],
  ];
  for (const [stage, size] of twoHostRow) {
    test(`two hosts on ${sizeOf(stage)}: ${size} each`, () => {
      const out = layoutRoom(input(stage, room(7, { hosts: 2 }), "stage"));
      assert.deepEqual(shape(out, "host").sizes, [size]);
    });
  }
  const oneHost: ReadonlyArray<readonly [Size, string]> = [
    [PHONE, "310 x 310"],
    [TABLET, "410 x 307"],
    [DESKTOP, "664 x 374"],
  ];
  for (const [stage, size] of oneHost) {
    test(`one host on ${sizeOf(stage)}: ${size}`, () => {
      const out = layoutRoom(input(stage, room(7), "stage"));
      assert.deepEqual(shape(out, "host").sizes, [size]);
    });
  }
  const guests: ReadonlyArray<readonly [Size, number, string, number]> = [
    [PHONE, 3, "225 x 300", 1],
    [PHONE, 4, "179 x 238", 1],
    [PHONE, 7, "116 x 146", 1],
    [PHONE, 12, "116 x 120", 2],
    [PHONE, 25, "116 x 120", 4],
    [PHONE, 50, "116 x 120", 8],
    [TABLET, 3, "533 x 300", 1],
    [TABLET, 4, "484 x 300", 1],
    [TABLET, 7, "159 x 119", 1],
    [TABLET, 12, "188 x 141", 1],
    [TABLET, 25, "188 x 120", 3],
    [TABLET, 50, "188 x 120", 5],
    [DESKTOP, 3, "650 x 366", 1],
    [DESKTOP, 4, "650 x 366", 1],
    [DESKTOP, 7, "176 x 132", 1],
    [DESKTOP, 12, "225 x 168", 1],
    [DESKTOP, 25, "225 x 153", 2],
    [DESKTOP, 50, "225 x 153", 4],
  ];
  for (const [stage, count, size, pages] of guests) {
    test(`two hosts, ${count} people on ${sizeOf(stage)}: guests ${size}, ${pages} page(s)`, () => {
      const out = layoutRoom(input(stage, room(count, { hosts: 2 }), "stage"));
      assert.deepEqual(shape(out, "guest"), { sizes: [size], pages });
    });
  }
  for (const [stage, hosts] of [[PHONE, 2], [DESKTOP, 1]] as const) {
    test(`web Hosts rail closes the gap under ${hosts} host(s) on ${sizeOf(stage)}`, () => {
      const people = room(hosts + 3, { hosts });
      const web = layoutRoom(input(stage, people, "stage", { platform: "web" }));
      const native = layoutRoom(input(stage, people, "stage", { platform: "tablet" }));
      const leaders = web.tiles.filter((tile) => tile.role === "host");
      const guests = web.tiles.filter((tile) => tile.role === "guest");
      const hostBottom = Math.max(...leaders.map((tile) => tile.y + tile.height));
      assert.deepEqual(leaders, native.tiles.filter((tile) => tile.role === "host"));
      assert.equal(guests.length, 3);
      assert.equal(web.pages, null);
      assert.ok(guests.every((tile) => tile.y === hostBottom + GAP));
      assert.ok(guests[0]!.x >= Math.min(...leaders.map((tile) => tile.x)));
      assert.ok(guests[2]!.x + guests[2]!.width <= Math.max(...leaders.map((tile) => tile.x + tile.width)));
      assert.ok(guests.every((tile) => tile.width === guests[0]!.width && tile.height === guests[0]!.height));
    });
  }
  const spotlight: ReadonlyArray<readonly [Size, string]> = [
    [PHONE, "151 x 151"],
    [TABLET, "238 x 178"],
    [DESKTOP, "342 x 256"],
  ];
  for (const [stage, size] of spotlight) {
    test(`spotlight fills the host row on ${sizeOf(stage)} at ${size}, and the row keeps its height`, () => {
      const people = room(12, { hosts: 2 });
      const plain = layoutRoom(input(stage, people, "stage"));
      const lit = layoutRoom(input(stage, people, "stage", { spotlight: ["g1", "g2"] }));
      assert.deepEqual(shape(lit, "host").sizes, [size]);
      assert.equal(lit.tiles.filter((t) => t.role === "host").length, 4);
      const guestTop = (out: LayoutOutput) => Math.min(...out.tiles.filter((t) => t.role === "guest").map((t) => t.y));
      assert.equal(guestTop(lit), guestTop(plain));
    });
  }
  test("spotlight takes at most two guests", () => {
    const out = layoutRoom(input(DESKTOP, room(12, { hosts: 2 }), "stage", { spotlight: ["g1", "g2", "g3"] }));
    assert.equal(out.tiles.filter((t) => t.role === "host").length, 4);
  });
  test("page text counts guests: 1 to 6 of 48 on a phone", () => {
    const out = layoutRoom(input(PHONE, room(50, { hosts: 2 }), "stage"));
    assert.deepEqual(out.pages, { count: 8, current: 0, first: 1, last: 6, total: 48 });
  });
  test("with no host present the co-host takes the row alone", () => {
    const people = room(7, { hosts: 2 }).filter((p) => p.id !== "host1");
    const out = layoutRoom(input(PHONE, people, "stage"));
    assert.deepEqual(out.tiles.filter((t) => t.role === "host").map((t) => t.id), ["host2"]);
  });
  test("with nobody to put in the host row the stage falls back to Grid", () => {
    const people: LayoutPerson[] = room(7).map((p) => ({ ...p, role: "guest" }));
    assert.equal(layoutRoom(input(PHONE, people, "stage")).mode, "grid");
  });
  test("a hosting viewer sits in the host row", () => {
    const out = layoutRoom(input(PHONE, room(7, { hosts: 2, selfRole: "host" }), "stage"));
    assert.ok(out.tiles.some((t) => t.id === "me" && t.role === "host"));
  });
});

describe("Duo and alone", () => {
  test("phone: the other person 366 x 488 centred, you 90 x 120 floating 12 in from bottom right", () => {
    const out = layoutRoom(input(PHONE, room(2), "grid"));
    assert.equal(out.mode, "duo");
    const main = out.tiles.find((t) => t.role === "main")!;
    const self = out.tiles.find((t) => t.role === "self-float")!;
    assert.deepEqual({ ...main }, { ...main, id: "host1", x: 0, y: 65, width: 366, height: 488 });
    assert.deepEqual([self.id, self.x, self.y, self.width, self.height], ["me", 264, 421, 90, 120]);
  });
  test("phone: the floating tile can sit top right instead", () => {
    const out = layoutRoom(input(PHONE, room(2), "grid", { viewer: { ...VIEWER, floatCorner: "top" } }));
    const self = out.tiles.find((t) => t.role === "self-float")!;
    assert.deepEqual([self.x, self.y], [264, 77]);
  });
  const sideBySide: ReadonlyArray<readonly [Size, string]> = [
    [TABLET_DOCKED, "304 x 405"],
    [TABLET, "484 x 363"],
    [DESKTOP, "692 x 519"],
    [DESKTOP_DOCKED, "512 x 384"],
    [WIDE, "932 x 699"],
  ];
  for (const [stage, size] of sideBySide) {
    test(`${sizeOf(stage)}: side by side at ${size}, you on the right`, () => {
      for (const view of VIEWS) {
        const out = layoutRoom(input(stage, room(2), view));
        assert.equal(out.mode, "duo");
        assert.deepEqual(shape(out).sizes, [size]);
        assert.equal(out.tiles[1]!.id, "me");
        assert.ok(out.tiles[1]!.x > out.tiles[0]!.x);
      }
    });
  }
  test("iPad portrait: stacked at 568 x 426, you below", () => {
    const out = layoutRoom(input({ width: 720, height: 860 }, room(2), "grid"));
    assert.deepEqual(shape(out).sizes, ["568 x 426"]);
    assert.ok(out.tiles[1]!.y > out.tiles[0]!.y);
  });
  test("hide self view in Duo shows only the other person", () => {
    const out = layoutRoom(input(PHONE, room(2), "grid", { viewer: { ...VIEWER, hideSelf: true } }));
    assert.deepEqual(out.tiles.map((t) => t.id), ["host1"]);
  });
  test("alone: your tile in the Duo position with the empty state", () => {
    const out = layoutRoom(input(PHONE, room(1, { selfRole: "host" }), "grid"));
    assert.equal(out.mode, "alone");
    assert.equal(out.empty, "alone");
    assert.deepEqual([out.tiles[0]!.id, sizeOf(out.tiles[0]!)], ["me", "366 x 488"]);
  });
  test("hide tiles without video leaving only you shows the alone layout", () => {
    const people = room(7, { cameraOff: ["host1", "g1", "g2", "g3", "g4", "g5"] });
    const out = layoutRoom(input(PHONE, people, "grid", { viewer: { ...VIEWER, hideNoVideo: true } }));
    assert.equal(out.mode, "alone");
    assert.equal(out.empty, "no-video");
  });
});

describe("Grid placement and pages", () => {
  test("you are the last cell of page 1 and are not repeated later", () => {
    const people = room(12);
    const page1 = layoutRoom(input(PHONE, people, "grid"));
    const page2 = layoutRoom(input(PHONE, people, "grid", { viewer: { ...VIEWER, page: 1 } }));
    assert.equal(page1.tiles.at(-1)!.id, "me");
    assert.equal(page1.tiles.length, 8);
    assert.ok(!page2.tiles.some((t) => t.id === "me"));
    assert.deepEqual(page1.pages, { count: 2, current: 0, first: 1, last: 8, total: 12 });
    assert.deepEqual(page2.pages, { count: 2, current: 1, first: 9, last: 12, total: 12 });
  });
  test("a page past the end lands on the last page", () => {
    const out = layoutRoom(input(PHONE, room(50), "grid", { viewer: { ...VIEWER, page: 40 } }));
    assert.deepEqual(out.pages, { count: 7, current: 6, first: 49, last: 50, total: 50 });
  });
  test("hide self view removes you from the grid", () => {
    const out = layoutRoom(input(PHONE, room(7), "grid", { viewer: { ...VIEWER, hideSelf: true } }));
    assert.ok(!out.tiles.some((t) => t.id === "me"));
    assert.equal(out.tiles.length, 6);
  });
  test("hide tiles without video removes camera-off tiles but keeps yours", () => {
    const people = room(7, { cameraOff: ["g1", "me"] });
    const out = layoutRoom(input(PHONE, people, "grid", { viewer: { ...VIEWER, hideNoVideo: true } }));
    assert.deepEqual(out.tiles.map((t) => t.id), ["host1", "g2", "g3", "g4", "g5", "me"]);
  });
  test("compact tiles under 120 wide use the medium radius", () => {
    const out = layoutRoom(input(PHONE, room(50), "grid", { viewer: { ...VIEWER, density: "more" } }));
    assert.ok(out.tiles.every((t) => t.radius === "md"));
    assert.ok(layoutRoom(input(PHONE, room(7), "grid")).tiles.every((t) => t.radius === "lg"));
  });
});

describe("speaking moves no tile", () => {
  const boxes = (out: LayoutOutput) => out.tiles.map((t) => [t.id, t.x, t.y, t.width, t.height]);
  for (const view of ["grid", "stage"] as const) {
    for (const [name, stage] of Object.entries(SPEC_STAGES)) {
      test(`${view} on ${name}: order, speaker and chip from new speech change no box`, () => {
        const everyone = room(25, { hosts: 2 });
        const byId = new Map(everyone.map((p) => [p.id, p]));
        const asOrder: OrderPerson[] = everyone.map((p, i) => ({ id: p.id, role: p.role, joinedAt: i, handRaisedAt: null }));
        const ctx = { pins: [], spotlight: [], recentSpeakers: [] as string[] };
        const first = stableOrder(null, asOrder, ctx);
        const lay = (ids: readonly string[], speaker: string | null) =>
          layoutRoom(input(stage, ids.map((id) => byId.get(id)!), view, { mainSpeakerId: speaker, chipSpeakerId: speaker }));
        const quiet = lay(first.ids, null);
        for (const speaker of ["g1", "g9", "g20", "host2"]) {
          const order = stableOrder(first, asOrder, { ...ctx, recentSpeakers: [speaker] });
          const loud = lay(order.ids, speaker);
          assert.deepEqual(boxes(loud), boxes(quiet));
          assert.deepEqual(loud.pages, quiet.pages);
        }
        // The same pipeline does move tiles when the order is rebuilt, so the check above can fail.
        const rebuilt = orderPeople(asOrder, { ...ctx, recentSpeakers: ["g20"] });
        assert.notDeepEqual(boxes(lay(rebuilt, "g20")), boxes(quiet));
      });
    }
  }
  test("speaker view: the main frame and every strip position stay fixed", () => {
    const people = room(25, { hosts: 2 });
    const a = layoutRoom(input(PHONE, people, "speaker", { mainSpeakerId: "g1" }));
    const b = layoutRoom(input(PHONE, people, "speaker", { mainSpeakerId: "g20" }));
    const frame = (out: LayoutOutput) => out.tiles.map((t) => [t.x, t.y, t.width, t.height]);
    assert.deepEqual(frame(a), frame(b));
    assert.deepEqual(a.filmstrip!.items.map((i) => i.x), b.filmstrip!.items.map((i) => i.x));
  });
});

describe("off-page speaker chip", () => {
  test("a speaker on another Grid page shows the chip with their page", () => {
    const out = layoutRoom(input(PHONE, room(25), "grid", { chipSpeakerId: "g20" }));
    assert.deepEqual(out.offPageSpeaker, { id: "g20", page: 2 });
  });
  test("a speaker on your page shows no chip", () => {
    const out = layoutRoom(input(PHONE, room(25), "grid", { chipSpeakerId: "g2" }));
    assert.equal(out.offPageSpeaker, null);
  });
  test("a speaker in the host row shows no chip", () => {
    const out = layoutRoom(input(PHONE, room(25, { hosts: 2 }), "stage", { viewer: { ...VIEWER, page: 2 }, chipSpeakerId: "host1" }));
    assert.equal(out.offPageSpeaker, null);
  });
  test("a guest on another Hosts page shows the chip", () => {
    const out = layoutRoom(input(PHONE, room(25, { hosts: 2 }), "stage", { chipSpeakerId: "g15" }));
    assert.deepEqual(out.offPageSpeaker, { id: "g15", page: 2 });
  });
  test("Speaker view never shows the chip", () => {
    const out = layoutRoom(input(PHONE, room(25), "speaker", { chipSpeakerId: "g20" }));
    assert.equal(out.offPageSpeaker, null);
  });
});

describe("decode budget (03-system section 4)", () => {
  const ids = (out: LayoutOutput) => out.decode.map((c) => c.id);
  const layers = (out: LayoutOutput) => [...new Set(out.decode.map((c) => c.layer))];

  test("the phone cap bites in one case: More tiles Grid past page 1 with hosts and pins off the page", () => {
    const order: OrderPerson[] = room(50, { hosts: 2 }).map((p, i) => ({ id: p.id, role: p.role, joinedAt: i, handRaisedAt: null }));
    const pins = ["g40", "g41", "g42", "g43"];
    const sorted = orderPeople(order, { pins, spotlight: [], recentSpeakers: [] });
    const byId = new Map(room(50, { hosts: 2 }).map((p) => [p.id, p]));
    const people = sorted.map((id) => byId.get(id)!);
    const out = layoutRoom(input(PHONE, people, "grid", { viewer: { ...VIEWER, pins, density: "more", page: 1 } }));
    assert.equal(out.decode.length, PHONE_DECODE_CAP);
    assert.deepEqual(ids(out).slice(0, 6), ["host1", "host2", ...pins]);
    const paused = out.tiles.filter((t) => t.video === "paused");
    const live = out.tiles.filter((t) => t.video === "live");
    assert.equal(out.tiles.length, 12);
    assert.equal(live.length, 6);
    assert.equal(paused.length, 6);
    assert.deepEqual(live.map((t) => t.id), out.tiles.slice(0, 6).map((t) => t.id));
    assert.ok(paused.every((t) => t.layer === null));
  });
  test("tablets and the web are not capped", () => {
    const out = layoutRoom(input(DESKTOP, room(50), "grid", { platform: "web" }));
    assert.equal(out.decode.length, 24);
  });
  test("every other phone layout stays under the cap", () => {
    for (const view of VIEWS) {
      for (const count of COUNTS) {
        const out = layoutRoom(input(PHONE, room(count, { hosts: 2 }), view));
        assert.ok(out.decode.length < PHONE_DECODE_CAP, `${view} at ${count}: ${out.decode.length}`);
      }
    }
  });
  test("Grid: medium under 12 tiles a page, low from 12", () => {
    assert.deepEqual(layers(layoutRoom(input(DESKTOP, room(7), "grid"))), ["medium"]);
    assert.deepEqual(layers(layoutRoom(input(DESKTOP, room(12), "grid"))), ["low"]);
    assert.deepEqual(layers(layoutRoom(input(PHONE, room(50), "grid", { viewer: { ...VIEWER, density: "more" } }))), ["low"]);
  });
  test("Grid off page 1: hosts and pins keep decoding", () => {
    const out = layoutRoom(input(DESKTOP, room(50, { hosts: 2 }), "grid", { viewer: { ...VIEWER, page: 1 } }));
    assert.deepEqual(ids(out).slice(0, 2), ["host1", "host2"]);
    assert.equal(out.decode.length, 27);
  });
  test("Speaker: high for the main tile, low for the visible filmstrip, nothing for the rest", () => {
    const out = layoutRoom(input(PHONE, room(50, { hosts: 2 }), "speaker", { mainSpeakerId: "g30" }));
    assert.deepEqual(out.decode.find((c) => c.id === "g30"), { id: "g30", layer: "high" });
    assert.ok(out.decode.filter((c) => c.id !== "g30").every((c) => c.layer === "low"));
    const visible = out.filmstrip!.items.slice(out.filmstrip!.first, out.filmstrip!.first + out.filmstrip!.visibleCount);
    assert.equal(out.decode.length, 1 + visible.length);
  });
  test("Hosts: high for the host row, low for guests at 6 or more a page, medium below", () => {
    const phone = layoutRoom(input(PHONE, room(50, { hosts: 2 }), "stage"));
    assert.deepEqual(phone.decode.filter((c) => c.id.startsWith("host")).map((c) => c.layer), ["high", "high"]);
    assert.deepEqual([...new Set(phone.decode.filter((c) => c.id.startsWith("g")).map((c) => c.layer))], ["low"]);
    const small = layoutRoom(input(DESKTOP, room(4, { hosts: 2 }), "stage"));
    assert.deepEqual(small.decode.map((c) => c.layer), ["high", "high", "medium"]);
  });
  test("camera-off people and you never claim a slot", () => {
    const out = layoutRoom(input(PHONE, room(7, { cameraOff: ["g1", "g2"] }), "grid"));
    assert.deepEqual(ids(out), ["host1", "g3", "g4", "g5"]);
    assert.equal(out.tiles.find((t) => t.id === "g1")?.video, "off");
    assert.equal(out.tiles.find((t) => t.id === "me")?.video, "self");
  });
  test("Duo decodes the other person at the high layer", () => {
    assert.deepEqual(layoutRoom(input(PHONE, room(2), "speaker")).decode, [{ id: "host1", layer: "high" }]);
  });
  test("pins past the platform limit are ignored, oldest first", () => {
    const pins = ["g1", "g2", "g3", "g4", "g5"];
    const out = layoutRoom(input(PHONE, room(50), "grid", { viewer: { ...VIEWER, pins, page: 5 } }));
    assert.deepEqual(ids(out).slice(1, 5), ["g2", "g3", "g4", "g5"]);
  });
});

describe("default view (03-system section 4, Defaults)", () => {
  const base = { saved: null, hostDefault: null, isEvent: false, hasCohost: false, tier: "compact", count: 3, previous: null } as const;
  test("1. your saved choice wins, in events too", () => {
    assert.deepEqual(resolveView({ ...base, saved: "grid", hostDefault: "speaker", isEvent: true }), { view: "grid", source: "saved" });
  });
  test("2. then the host's default for this Lynk", () => {
    assert.deepEqual(resolveView({ ...base, hostDefault: "speaker", isEvent: true }), { view: "speaker", source: "host" });
  });
  test("3. then Hosts for an event or a Lynk with a co-host", () => {
    assert.deepEqual(resolveView({ ...base, isEvent: true }), { view: "stage", source: "auto" });
    assert.deepEqual(resolveView({ ...base, hasCohost: true }), { view: "stage", source: "auto" });
  });
  test("4. compact: Speaker from 7, back to Grid only at 5 or fewer", () => {
    assert.equal(resolveView({ ...base, count: 6 }).view, "grid");
    assert.equal(resolveView({ ...base, count: 7 }).view, "speaker");
    assert.equal(resolveView({ ...base, count: 6, previous: "speaker" }).view, "speaker");
    assert.equal(resolveView({ ...base, count: 5, previous: "speaker" }).view, "grid");
  });
  test("5. Grid otherwise, including regular stages at 50", () => {
    assert.deepEqual(resolveView({ ...base, tier: "regular", count: 50 }), { view: "grid", source: "auto" });
  });
});

describe("input the screens can send by accident", () => {
  test("nobody in the Lynk yet returns an empty stage, not an error", () => {
    const out = layoutRoom(input(PHONE, [], "grid"));
    assert.deepEqual([out.mode, out.tiles.length, out.empty, out.decode.length], ["alone", 0, "alone", 0]);
  });
  test("hide self view still applies when hiding camera-off tiles leaves only you", () => {
    const people = room(3, { cameraOff: ["host1", "g1"] });
    const out = layoutRoom(input(PHONE, people, "grid", { viewer: { ...VIEWER, hideSelf: true, hideNoVideo: true } }));
    assert.deepEqual([out.mode, out.tiles.length, out.empty], ["alone", 0, "no-video"]);
  });
  test("the host row never holds more than four, extra hosts go to the guest pages", () => {
    const people: LayoutPerson[] = [
      { id: "h1", role: "host", hasVideo: true },
      { id: "h2", role: "co-host", hasVideo: true },
      { id: "h3", role: "co-host", hasVideo: true },
      { id: "h4", role: "co-host", hasVideo: true },
      ...room(6).filter((p) => p.role === "guest"),
    ];
    for (const stage of [PHONE, TABLET, DESKTOP, { width: 1726, height: 523 }]) {
      const out = layoutRoom(input(stage, people, "stage", { spotlight: ["g1"] }));
      assert.equal(out.tiles.filter((t) => t.role === "host").length, 4);
      assertSound(out, stage, `5 for the row on ${sizeOf(stage)}`);
    }
  });
  test("repeated ids give one tile each; a repeated pin or spotlight uses one slot", () => {
    const people = room(7);
    const doubled = [...people, people[2]!];
    const out = layoutRoom(input(DESKTOP, doubled, "stage", { spotlight: ["g1", "g1", "g2"] }));
    const ids = out.tiles.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(out.tiles.filter((t) => t.role === "host").map((t) => t.id), ["host1", "g1", "g2"]);
    const pins = ["g1", "g2", "g1", "g3", "g4", "g5"];
    const phone = layoutRoom(input(PHONE, room(50), "grid", { viewer: { ...VIEWER, pins, page: 5 } }));
    assert.deepEqual(phone.decode.slice(1, 5).map((c) => c.id), ["g1", "g3", "g4", "g5"]);
  });
  test("a page or filmstrip position that is not a number lands on the start", () => {
    const grid = layoutRoom(input(PHONE, room(25), "grid", { viewer: { ...VIEWER, page: Number.NaN } }));
    assert.equal(grid.pages?.current, 0);
    const strip = layoutRoom(input(PHONE, room(25), "speaker", { viewer: { ...VIEWER, filmstripFirst: Number.NaN } }));
    assert.equal(strip.filmstrip?.first, 0);
  });
  test("a stage too small for a tile returns no boxes outside it", () => {
    for (const stage of [{ width: 100, height: 50 }, { width: 605, height: 39 }, { width: 217, height: 85 }, { width: 0, height: 0 }]) {
      for (const view of VIEWS) {
        const out = layoutRoom(input(stage, room(12), view));
        for (const t of out.tiles) {
          assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.width <= stage.width && t.y + t.height <= stage.height, `${view} ${sizeOf(stage)}`);
        }
      }
    }
  });
  test("the phone cap follows the platform, whatever the stage width", () => {
    const out = layoutRoom(input({ width: 844, height: 390 }, room(20), "grid", { platform: "phone" }));
    assert.equal(out.decode.length, PHONE_DECODE_CAP);
  });
});
