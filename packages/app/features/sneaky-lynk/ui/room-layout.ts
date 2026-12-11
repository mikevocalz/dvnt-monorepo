/**
 * The Sneaky Lynk room layout for app and web: the measured stage box and the
 * people in, tile boxes, pages and the decode list out. Pure: no React, no
 * media, no platform imports. The screens measure the stage box (onLayout on
 * the app, a ResizeObserver on web) and pass it in.
 *
 * Spec: docs/lynk/one-room/07-handoff.md section 3 (contract and rules) and
 * 03-system.md section 4 (every worked size). Supersedes
 * native-stage-layout.ts and guest-gallery-layout.ts, which stay in place
 * until the screens move onto this module.
 *
 * Sizes are whole points. A box is first floored, then clamped by deriving
 * the out-of-range side from the other one, also floored, so rounding never
 * pushes a box outside its tier's aspect range.
 */
import { TABLET_MIN_WIDTH, WIDE_MIN_WIDTH } from "./stage-layout.ts";

/** Code names of the three views. On screen they are Hosts, Speaker and Grid. */
export type ViewName = "stage" | "speaker" | "grid";

export const VIEW_LABELS: Readonly<Record<ViewName, string>> = {
  stage: "Hosts",
  speaker: "Speaker",
  grid: "Grid",
};

export type Tier = "compact" | "regular" | "wide";
export type Density = "default" | "more";
/** Selects platform-specific behavior; the tier comes from the stage box. */
export type LayoutPlatform = "phone" | "tablet" | "web";
export type PersonRole = "host" | "co-host" | "guest";
export type SimulcastLayer = "low" | "medium" | "high";

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Box extends Size {
  readonly x: number;
  readonly y: number;
}

/** An aspect ratio as whole numbers, so comparisons stay exact. */
export interface Ratio {
  readonly w: number;
  readonly h: number;
}

export interface AspectClamp {
  readonly min: Ratio;
  readonly max: Ratio;
}

/** Between tiles, and between the tiles and the page controls. */
export const GAP = 8;
/** Page controls: a 44 pt band plus the 8 pt gap above it. */
export const PAGE_CONTROLS_HEIGHT = 44;
export const PAGE_BAND = PAGE_CONTROLS_HEIGHT + GAP;
/** A stage at least this big is wide: all 50 people on one Grid page (design question 5). */
export const WIDE_STAGE: Size = { width: 1600, height: 900 };
/** Stages under TABLET_MIN_WIDTH: portrait to square tiles. */
export const COMPACT_CLAMP: AspectClamp = { min: { w: 3, h: 4 }, max: { w: 1, h: 1 } };
/** Regular and wide stages: 4:3 to 16:9 tiles. */
export const REGULAR_CLAMP: AspectClamp = { min: { w: 4, h: 3 }, max: { w: 16, h: 9 } };
/** Phones decode at most this many videos (design question 7). */
export const PHONE_DECODE_CAP = 12;
/** Grid pages with this many tiles or more receive the low simulcast layer. */
export const GRID_LOW_LAYER_MIN_TILES = 12;
/** Hosts view guest pages with this many tiles or more receive the low layer. */
export const HOSTS_LOW_LAYER_MIN_GUESTS = 6;
/** Pins per viewer (open item C). */
export const PIN_LIMIT: Readonly<Record<LayoutPlatform, number>> = { phone: 4, tablet: 9, web: 9 };
/** Guests a host may spotlight besides the hosts (open item C). */
export const SPOTLIGHT_LIMIT = 2;
/**
 * The Hosts view row holds 1 to 4 people: two hosts plus two spotlit guests.
 * SQL allows at most two hosts (WS-3); anyone past four goes to the guest pages.
 */
export const HOST_ROW_LIMIT = 4;
/** Your floating tile in a phone Duo. */
export const SELF_FLOAT: Size = { width: 90, height: 120 };
export const SELF_FLOAT_INSET = 12;
/** Tiles narrower than this use the medium radius. */
export const SMALL_TILE_WIDTH = 120;

/** A compact stage this much taller than wide uses the phone shapes. */
const TALL_STAGE_RATIO = 1.25;
/** Desktop stages this wide fit six guests across in the Hosts view, five below. */
const SIX_GUEST_COLUMNS_MIN_WIDTH = 1200;

export interface LayoutPerson {
  readonly id: string;
  readonly role: PersonRole;
  /** The person publishes a camera track. */
  readonly hasVideo: boolean;
}

export interface LayoutViewer {
  readonly selfId: string;
  /** Oldest first. Only the latest PIN_LIMIT count. */
  readonly pins: readonly string[];
  readonly hideSelf: boolean;
  readonly hideNoVideo: boolean;
  readonly density: Density;
  /** Zero-based. Clamped to the pages that exist. */
  readonly page: number;
  /** Corner of your floating Duo tile on a phone. Default bottom. */
  readonly floatCorner?: "bottom" | "top";
  /** Index of the first filmstrip item in view after scrolling. Default 0. */
  readonly filmstripFirst?: number;
}

export interface LayoutInput {
  /** The measured stage box, never the viewport. */
  readonly stage: Size;
  /** Everyone in the Lynk, already in display order (room-order.ts). */
  readonly people: readonly LayoutPerson[];
  readonly view: ViewName;
  readonly viewer: LayoutViewer;
  /** Spotlit guests, up to SPOTLIGHT_LIMIT. */
  readonly spotlight: readonly string[];
  readonly platform: LayoutPlatform;
  /** Speaker view main tile from nextMainSpeaker (speech-hold.ts), before pins. */
  readonly mainSpeakerId: string | null;
  /** The person nextChipSpeaker names; the layout decides whether they are off your page. */
  readonly chipSpeakerId: string | null;
}

/** Slot kinds. In Grid, hosts use "host" so the screens can mark them. */
export type TileRole = "main" | "host" | "guest" | "self-float";
export type TileRadius = "md" | "lg" | "xl";
/**
 * live: decoded. paused: has a camera but is past the decode cap ("Video
 * paused to save data"). off: no camera. self: your local preview.
 */
export type TileVideo = "live" | "paused" | "off" | "self";

export interface Tile extends Box {
  readonly id: string;
  readonly role: TileRole;
  readonly radius: TileRadius;
  readonly video: TileVideo;
  readonly layer: SimulcastLayer | null;
}

export interface PageInfo {
  readonly count: number;
  /** Zero-based page on screen. */
  readonly current: number;
  /** One-based positions for "People {first} to {last} of {total}". */
  readonly first: number;
  readonly last: number;
  readonly total: number;
}

export type FilmstripItem =
  | {
      readonly kind: "person";
      readonly id: string;
      /** Left edge in the filmstrip's scroll content. */
      readonly x: number;
      /** The main person keeps their strip tile, showing their avatar. */
      readonly showsAvatar: boolean;
      readonly video: TileVideo;
      readonly layer: SimulcastLayer | null;
    }
  | { readonly kind: "see-everyone"; readonly x: number };

export interface Filmstrip {
  /** The strip's box on the stage; items scroll inside it. */
  readonly box: Box;
  readonly tile: Size;
  readonly first: number;
  readonly visibleCount: number;
  readonly items: readonly FilmstripItem[];
}

export interface DecodeClaim {
  readonly id: string;
  readonly layer: SimulcastLayer;
}

export interface LayoutOutput {
  readonly tier: Tier;
  readonly platform: LayoutPlatform;
  readonly mode: "duo" | "alone" | ViewName;
  readonly tiles: readonly Tile[];
  readonly filmstrip: Filmstrip | null;
  readonly pages: PageInfo | null;
  /** Where the page controls go when there is more than one page. */
  readonly pageBand: Box | null;
  /** Ids that get video, in claim order: hosts, pins, the main tile, the visible page. Capped on phones. */
  readonly decode: readonly DecodeClaim[];
  readonly offPageSpeaker: { readonly id: string; readonly page: number } | null;
  /** "alone": nobody else is here. "no-video": hiding camera-off tiles left only you. */
  readonly empty: "alone" | "no-video" | null;
}

type StageShape = "phone" | "square" | "portrait" | "tablet" | "desktop" | "wide";

interface Slot {
  readonly id: string;
  readonly role: TileRole;
  readonly box: Box;
}

interface Placement {
  readonly mode: LayoutOutput["mode"];
  readonly slots: readonly Slot[];
  readonly filmstrip: { readonly box: Box; readonly tile: Size; readonly first: number; readonly visibleCount: number; readonly ids: readonly string[] } | null;
  readonly mainId: string | null;
  readonly pages: PageInfo | null;
  readonly pageOf: ReadonlyMap<string, number>;
  /** Ids in claim order before filtering and the cap. */
  readonly claims: readonly string[];
  readonly layerOf: (id: string) => SimulcastLayer;
  readonly empty: LayoutOutput["empty"];
}

// ---------------------------------------------------------------- geometry

export function tierFor(stage: Size): Tier {
  if (stage.width < TABLET_MIN_WIDTH) return "compact";
  if (stage.width >= WIDE_STAGE.width && stage.height >= WIDE_STAGE.height) return "wide";
  return "regular";
}

export function clampFor(tier: Tier): AspectClamp {
  return tier === "compact" ? COMPACT_CLAMP : REGULAR_CLAMP;
}

function shapeFor(stage: Size, tier: Tier): StageShape {
  if (tier === "wide") return "wide";
  if (tier === "compact") return stage.height >= stage.width * TALL_STAGE_RATIO ? "phone" : "square";
  if (stage.height > stage.width) return "portrait";
  return stage.width < WIDE_MIN_WIDTH ? "tablet" : "desktop";
}

/** The largest box inside width x height that holds the clamp. */
export function clampSize(width: number, height: number, clamp: AspectClamp): Size {
  let w = Math.max(0, Math.floor(width));
  let h = Math.max(0, Math.floor(height));
  if (w * clamp.max.h > h * clamp.max.w) w = Math.floor((h * clamp.max.w) / clamp.max.h);
  else if (w * clamp.min.h < h * clamp.min.w) h = Math.floor((w * clamp.min.h) / clamp.min.w);
  return { width: w, height: h };
}

/** The largest box of `ratio` inside width x height, then held to the clamp. */
export function fitRatio(width: number, height: number, ratio: Ratio, clamp: AspectClamp): Size {
  const w = Math.floor(width);
  const h = Math.floor(height);
  return w * ratio.h > h * ratio.w
    ? clampSize((h * ratio.w) / ratio.h, h, clamp)
    : clampSize(w, (w * ratio.h) / ratio.w, clamp);
}

/** One cell's length when `count` cells and their gaps share `total`. */
function cellLength(total: number, count: number): number {
  return Math.max(0, Math.floor((total - GAP * (count - 1)) / count));
}

const span = (count: number, length: number) => count * length + (count - 1) * GAP;

/**
 * Lay ids out in reading order on a cols x rows grid of `size` tiles,
 * centred in `area`. A short last row is centred too.
 */
function placeGrid(ids: readonly string[], cols: number, rows: number, size: Size, area: Box): Box[] {
  const left = area.x + Math.max(0, Math.floor((area.width - span(cols, size.width)) / 2));
  const top = area.y + Math.max(0, Math.floor((area.height - span(rows, size.height)) / 2));
  return ids.map((_, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const inRow = Math.min(cols, ids.length - row * cols);
    const inset = Math.floor((span(cols, size.width) - span(inRow, size.width)) / 2);
    return {
      x: left + inset + col * (size.width + GAP),
      y: top + row * (size.height + GAP),
      width: size.width,
      height: size.height,
    };
  });
}

// ---------------------------------------------------------------- pages

/** Split ids into pages; you take the last cell of page 1 and are not repeated. */
function paginate(ids: readonly string[], perPage: number, selfId: string): string[][] {
  const others = ids.filter((id) => id !== selfId);
  const withSelf = others.length < ids.length;
  const pages: string[][] = [];
  const firstCount = withSelf ? perPage - 1 : perPage;
  pages.push([...others.slice(0, firstCount), ...(withSelf ? [selfId] : [])]);
  for (let start = firstCount; start < others.length; start += perPage) {
    pages.push(others.slice(start, start + perPage));
  }
  return pages;
}

function pageInfo(pages: readonly string[][], requested: number): { info: PageInfo | null; current: number } {
  const wanted = Number.isFinite(requested) ? Math.floor(requested) : 0;
  const current = Math.max(0, Math.min(wanted, pages.length - 1));
  if (pages.length < 2) return { info: null, current: 0 };
  const before = pages.slice(0, current).reduce((sum, page) => sum + page.length, 0);
  const total = pages.reduce((sum, page) => sum + page.length, 0);
  return {
    info: { count: pages.length, current, first: before + 1, last: before + pages[current]!.length, total },
    current,
  };
}

function pageIndex(pages: readonly string[][]): Map<string, number> {
  const index = new Map<string, number>();
  pages.forEach((page, number) => page.forEach((id) => index.set(id, number)));
  return index;
}

// ---------------------------------------------------------------- shared context

interface Context {
  readonly stage: Size;
  readonly tier: Tier;
  readonly shape: StageShape;
  readonly clamp: AspectClamp;
  readonly selfId: string;
  readonly people: readonly LayoutPerson[];
  readonly byId: ReadonlyMap<string, LayoutPerson>;
  readonly hosts: readonly string[];
  readonly pins: readonly string[];
  readonly spotlight: readonly string[];
  readonly viewer: LayoutViewer;
  readonly input: LayoutInput;
}

const isHost = (person: LayoutPerson | undefined) => person !== undefined && person.role !== "guest";

/** People on screen after the viewer's hide options; your own tile ignores "hide tiles without video". */
function shownIds(ctx: Context, ids: readonly string[]): string[] {
  return ids.filter((id) => {
    if (id === ctx.selfId) return !ctx.viewer.hideSelf;
    return !ctx.viewer.hideNoVideo || ctx.byId.get(id)?.hasVideo === true;
  });
}

// ---------------------------------------------------------------- Duo and alone

function duoBoxes(ctx: Context, count: 1 | 2): Box[] {
  const { width, height } = ctx.stage;
  switch (ctx.shape) {
    case "phone": {
      const size = fitRatio(width, height, COMPACT_CLAMP.min, ctx.clamp);
      return [{ x: Math.floor((width - size.width) / 2), y: Math.floor((height - size.height) / 2), ...size }];
    }
    case "portrait": {
      const size = fitRatio(width, cellLength(height, 2), REGULAR_CLAMP.min, ctx.clamp);
      return placeGrid(count === 2 ? ["a", "b"] : ["a"], 1, count, size, { x: 0, y: 0, width, height });
    }
    default: {
      const ratio = ctx.tier === "compact" ? COMPACT_CLAMP.min : REGULAR_CLAMP.min;
      const size = fitRatio(cellLength(width, 2), height, ratio, ctx.clamp);
      return placeGrid(count === 2 ? ["a", "b"] : ["a"], count, 1, size, { x: 0, y: 0, width, height });
    }
  }
}

function layoutDuoOrAlone(ctx: Context): Placement {
  const ids = ctx.people.map((p) => p.id);
  const others = ids.filter((id) => id !== ctx.selfId);
  const hasSelf = others.length < ids.length;
  const base = {
    filmstrip: null,
    pages: null,
    pageOf: new Map<string, number>(),
    layerOf: (): SimulcastLayer => "high",
  };
  if (ids.length === 1) {
    const [box] = duoBoxes(ctx, 1);
    return {
      ...base,
      mode: "alone",
      slots: [{ id: ids[0]!, role: "main", box: box! }],
      mainId: null,
      claims: others,
      empty: hasSelf ? "alone" : null,
    };
  }
  const main = others[0]!;
  const second = hasSelf ? ctx.selfId : others[1]!;
  const showSecond = !(hasSelf && ctx.viewer.hideSelf);
  const claims = [main, ...(hasSelf ? [] : [second])];
  if (!showSecond) {
    const [box] = duoBoxes(ctx, 1);
    return { ...base, mode: "duo", slots: [{ id: main, role: "main", box: box! }], mainId: main, claims, empty: null };
  }
  if (ctx.shape === "phone" && hasSelf) {
    const [frame] = duoBoxes(ctx, 1);
    const top = ctx.viewer.floatCorner === "top";
    const float: Box = {
      ...SELF_FLOAT,
      x: frame!.x + frame!.width - SELF_FLOAT_INSET - SELF_FLOAT.width,
      y: top ? frame!.y + SELF_FLOAT_INSET : frame!.y + frame!.height - SELF_FLOAT_INSET - SELF_FLOAT.height,
    };
    return {
      ...base,
      mode: "duo",
      slots: [
        { id: main, role: "main", box: frame! },
        { id: second, role: "self-float", box: float },
      ],
      mainId: main,
      claims,
      empty: null,
    };
  }
  const [first, next] = duoBoxes(ctx, 2);
  return {
    ...base,
    mode: "duo",
    slots: [
      { id: main, role: "main", box: first! },
      { id: second, role: "main", box: next! },
    ],
    mainId: main,
    claims,
    empty: null,
  };
}

// ---------------------------------------------------------------- Grid

interface GridShape {
  readonly cols: number;
  readonly rows: number;
}

/** Compact stages change shape only at fixed counts, so 7 people never become a page of 6 and a page of 1. */
function compactGridShape(count: number, shape: StageShape, density: Density): GridShape {
  if (shape === "phone") {
    if (count <= 4) return { cols: 2, rows: 2 };
    if (count <= 6) return { cols: 2, rows: 3 };
    if (count <= 8) return { cols: 2, rows: 4 };
    return density === "more" ? { cols: 3, rows: 4 } : { cols: 2, rows: 4 };
  }
  if (count <= 4) return { cols: 2, rows: 2 };
  if (count <= 9) return { cols: 3, rows: 3 };
  return density === "more" ? { cols: 4, rows: 4 } : { cols: 3, rows: 3 };
}

/** The full-page shape on regular and wide stages. */
function pageShape(shape: StageShape, density: Density): GridShape {
  switch (shape) {
    case "wide":
      return { cols: 9, rows: 6 };
    case "portrait":
      return density === "more" ? { cols: 4, rows: 6 } : { cols: 3, rows: 6 };
    case "tablet":
      return density === "more" ? { cols: 5, rows: 4 } : { cols: 4, rows: 4 };
    default:
      return { cols: 5, rows: 5 };
  }
}

/**
 * Below one full page: the cols x rows, no larger than the page shape, that
 * hold everyone with the largest tile inside the clamp; a tie goes to fewer
 * cells.
 */
function bestRegularShape(count: number, page: GridShape, stage: Size, clamp: AspectClamp): GridShape {
  let best: { shape: GridShape; area: number; cells: number } | null = null;
  for (let cols = 1; cols <= page.cols; cols++) {
    for (let rows = 1; rows <= page.rows; rows++) {
      if (cols * rows < count) continue;
      const size = clampSize(cellLength(stage.width, cols), cellLength(stage.height, rows), clamp);
      const area = size.width * size.height;
      const cells = cols * rows;
      if (best === null || area > best.area || (area === best.area && cells < best.cells)) {
        best = { shape: { cols, rows }, area, cells };
      }
    }
  }
  return best?.shape ?? page;
}

function layoutGrid(ctx: Context): Placement {
  const shown = shownIds(ctx, ctx.people.map((p) => p.id));
  const count = shown.length;
  const { width, height } = ctx.stage;
  let shape: GridShape;
  if (ctx.tier === "compact") {
    shape = compactGridShape(count, ctx.shape, ctx.viewer.density);
  } else {
    const page = pageShape(ctx.shape, ctx.viewer.density);
    shape = count > page.cols * page.rows ? page : bestRegularShape(count, page, ctx.stage, ctx.clamp);
  }
  // Short stages (a landscape phone) page fewer tiles rather than draw any under 44 pt.
  shape = fitGuestShape(shape, { x: 0, y: 0, width, height }, count, ctx.clamp);
  const perPage = shape.cols * shape.rows;
  const pages = paginate(shown, perPage, ctx.selfId);
  const { info, current } = pageInfo(pages, ctx.viewer.page);
  const area: Box = { x: 0, y: 0, width, height: info ? height - PAGE_BAND : height };
  const size = clampSize(cellLength(area.width, shape.cols), cellLength(area.height, shape.rows), ctx.clamp);
  const onPage = pages[current]!;
  const boxes = placeGrid(onPage, shape.cols, shape.rows, size, area);
  const layer: SimulcastLayer = onPage.length >= GRID_LOW_LAYER_MIN_TILES ? "low" : "medium";
  return {
    mode: "grid",
    slots: onPage.map((id, i) => ({ id, role: isHost(ctx.byId.get(id)) ? "host" : "guest", box: boxes[i]! })),
    filmstrip: null,
    mainId: null,
    pages: info,
    pageOf: pageIndex(pages),
    claims: [...ctx.hosts, ...ctx.pins, ...onPage],
    layerOf: () => layer,
    empty: null,
  };
}

// ---------------------------------------------------------------- Speaker

const FILMSTRIP: Readonly<Record<StageShape, Size>> = {
  phone: { width: 72, height: 96 },
  square: { width: 72, height: 96 },
  portrait: { width: 128, height: 96 },
  tablet: { width: 128, height: 96 },
  desktop: { width: 150, height: 112 },
  wide: { width: 150, height: 112 },
};

/** Latest pin, else the held speaker, else the first host, else the first person; never you. */
function pickMain(ctx: Context): string | null {
  const usable = (id: string | null | undefined): id is string =>
    typeof id === "string" && id !== ctx.selfId && ctx.byId.has(id);
  const pinned = [...ctx.pins].reverse().find(usable);
  if (pinned) return pinned;
  if (usable(ctx.input.mainSpeakerId)) return ctx.input.mainSpeakerId;
  return ctx.hosts.find(usable) ?? ctx.people.map((p) => p.id).find(usable) ?? null;
}

function layoutSpeaker(ctx: Context): Placement {
  const { width, height } = ctx.stage;
  const tile = FILMSTRIP[ctx.shape];
  const mainArea = Math.max(0, height - tile.height - GAP);
  const mainSize = clampSize(width, mainArea, ctx.clamp);
  const mainId = pickMain(ctx);
  const shown = shownIds(ctx, ctx.people.map((p) => p.id));
  const stripIds = [...shown.filter((id) => id !== ctx.selfId), ...shown.filter((id) => id === ctx.selfId)];
  const itemCount = stripIds.length + 1;
  const visibleCount = Math.max(1, Math.floor((width + GAP) / (tile.width + GAP)));
  const requested = ctx.viewer.filmstripFirst ?? 0;
  const wanted = Number.isFinite(requested) ? Math.floor(requested) : 0;
  const first = Math.max(0, Math.min(wanted, itemCount - visibleCount));
  const visible = stripIds.slice(first, first + visibleCount).filter((id) => id !== mainId);
  return {
    mode: "speaker",
    slots: mainId
      ? [
          {
            id: mainId,
            role: "main",
            box: { x: Math.floor((width - mainSize.width) / 2), y: Math.floor((mainArea - mainSize.height) / 2), ...mainSize },
          },
        ]
      : [],
    filmstrip: {
      box: { x: 0, y: height - tile.height, width, height: tile.height },
      tile,
      first,
      visibleCount,
      ids: stripIds,
    },
    mainId,
    pages: null,
    pageOf: new Map(),
    claims: [...ctx.hosts, ...ctx.pins, ...(mainId ? [mainId] : []), ...visible],
    layerOf: (id) => (id === mainId ? "high" : "low"),
    empty: null,
  };
}

// ---------------------------------------------------------------- Hosts

/** Guest page shape under the host row: rows x cols. */
function guestPageShape(shape: StageShape, width: number): GridShape {
  switch (shape) {
    case "phone":
      return { cols: 3, rows: 2 };
    case "square":
      return { cols: 4, rows: 2 };
    case "portrait":
      return { cols: 4, rows: 3 };
    case "tablet":
      return { cols: 5, rows: 2 };
    case "wide":
      return { cols: 8, rows: 2 };
    default:
      return { cols: width >= SIX_GUEST_COLUMNS_MIN_WIDTH ? 6 : 5, rows: 2 };
  }
}

/** Host row tiles: 1 or 2 across; 3 or 4 (spotlight) as 2 x 2 on compact and portrait stages, 4 across otherwise. */
function hostRowBoxes(ctx: Context, ids: readonly string[], row: Box): Box[] {
  const count = ids.length;
  if (count <= 2) {
    const cellWidth = cellLength(row.width, count);
    const size =
      ctx.tier === "compact"
        ? clampSize(cellWidth, row.height, ctx.clamp)
        : fitRatio(cellWidth, row.height, ctx.shape === "desktop" || ctx.shape === "wide" ? REGULAR_CLAMP.max : REGULAR_CLAMP.min, ctx.clamp);
    return placeGrid(ids, count, 1, size, row);
  }
  if (ctx.tier === "compact" || ctx.shape === "portrait") {
    const size = clampSize(cellLength(row.width, 2), cellLength(row.height, 2), ctx.clamp);
    return placeGrid(ids, 2, 2, size, row);
  }
  const size = clampSize(cellLength(row.width, 4), row.height, ctx.clamp);
  return placeGrid(ids, 4, 1, size, row);
}

/** Smallest Grid or Hosts-view guest tile side: one 44 pt touch target (07-handoff section 13). */
export const MIN_GUEST_TILE = 44;

/**
 * Drop rows, then columns, from the guest page shape until each cell holds a
 * 44 pt target. Only short stages (a landscape phone) ever shrink: the
 * planned shapes already clear it everywhere else. Never below 1 x 1.
 */
function fitGuestShape<T extends { cols: number; rows: number }>(
  shape: T,
  area: Box,
  guestCount: number,
  clamp: AspectClamp,
): T {
  let { cols, rows } = shape;
  const fits = (c: number, r: number) => {
    const paged = guestCount > c * r;
    const height = paged ? area.height - PAGE_BAND : area.height;
    const size = clampSize(cellLength(area.width, c), cellLength(height, r), clamp);
    return size.width >= MIN_GUEST_TILE && size.height >= MIN_GUEST_TILE;
  };
  while (!fits(cols, rows) && rows > 1) rows -= 1;
  while (!fits(cols, rows) && cols > 1) cols -= 1;
  return cols === shape.cols && rows === shape.rows ? shape : { ...shape, cols, rows };
}

/** A single web guest row follows the visible host tiles, not the unused
 * second half of the canvas. The small cap keeps the host prominent on wide
 * stages. Keep the original layout if the host footprint is too narrow. */
function placeWebGuestRail(ctx: Context, ids: readonly string[], hosts: readonly Box[], area: Box): Box[] | null {
  if (!hosts.length) return null;
  const left = Math.min(...hosts.map((box) => box.x));
  const right = Math.max(...hosts.map((box) => box.x + box.width));
  const top = Math.max(...hosts.map((box) => box.y + box.height)) + GAP;
  const width = right - left;
  const height = area.y + area.height - top;
  const ratio = ctx.tier === "compact" ? COMPACT_CLAMP.max : REGULAR_CLAMP.min;
  const size = fitRatio(Math.min(176, cellLength(width, ids.length)), height, ratio, ctx.clamp);
  if (size.width < MIN_GUEST_TILE || size.height < MIN_GUEST_TILE) return null;
  return placeGrid(ids, ids.length, 1, size, { x: left, y: top, width, height: size.height });
}

function layoutHosts(ctx: Context): Placement {
  const { width, height } = ctx.stage;
  const rowMembers = [...ctx.hosts, ...ctx.spotlight].slice(0, HOST_ROW_LIMIT);
  const rowIds = shownIds(ctx, rowMembers);
  if (rowIds.length === 0) return layoutGrid(ctx);
  const rowHeight = Math.ceil(height / 2);
  const row: Box = { x: 0, y: 0, width, height: rowHeight };
  const rowBoxes = hostRowBoxes(ctx, rowIds, row);
  const inRow = new Set(rowMembers);
  const guests = shownIds(
    ctx,
    ctx.people.map((p) => p.id).filter((id) => !inRow.has(id)),
  );
  const areaTop = rowHeight + GAP;
  const fullArea: Box = { x: 0, y: areaTop, width, height: height - areaTop };
  let guestBoxes: Box[] = [];
  let pages: string[][] = [guests];
  let info: PageInfo | null = null;
  let onPage: readonly string[] = guests;
  if (guests.length === 1) {
    const size =
      ctx.tier === "compact"
        ? fitRatio(fullArea.width, fullArea.height, COMPACT_CLAMP.min, ctx.clamp)
        : clampSize(fullArea.width, fullArea.height, ctx.clamp);
    guestBoxes = placeGrid(guests, 1, 1, size, fullArea);
  } else if (guests.length === 2) {
    const size = clampSize(cellLength(fullArea.width, 2), fullArea.height, ctx.clamp);
    guestBoxes = placeGrid(guests, 2, 1, size, fullArea);
  } else if (guests.length > 2) {
    const shape = fitGuestShape(guestPageShape(ctx.shape, width), fullArea, guests.length, ctx.clamp);
    pages = paginate(guests, shape.cols * shape.rows, ctx.selfId);
    const paged = pageInfo(pages, ctx.viewer.page);
    info = paged.info;
    onPage = pages[paged.current]!;
    const area: Box = info ? { ...fullArea, height: fullArea.height - PAGE_BAND } : fullArea;
    const size = clampSize(cellLength(area.width, shape.cols), cellLength(area.height, shape.rows), ctx.clamp);
    const rail = ctx.input.platform === "web" && !info && onPage.length <= shape.cols
      ? placeWebGuestRail(ctx, onPage, rowBoxes, area)
      : null;
    guestBoxes = rail ?? placeGrid(onPage, shape.cols, shape.rows, size, area);
  }
  // A stage too short for a host row and 44 pt guests (a landscape phone)
  // lays everyone out in the Grid instead, hosts first.
  if (guestBoxes.some((box) => box.width < MIN_GUEST_TILE || box.height < MIN_GUEST_TILE)) return layoutGrid(ctx);
  const guestLayer: SimulcastLayer = onPage.length >= HOSTS_LOW_LAYER_MIN_GUESTS ? "low" : "medium";
  const rowSet = new Set(rowIds);
  return {
    mode: "stage",
    slots: [
      ...rowIds.map((id, i): Slot => ({ id, role: "host", box: rowBoxes[i]! })),
      ...onPage.map((id, i): Slot => ({ id, role: "guest", box: guestBoxes[i]! })),
    ],
    filmstrip: null,
    mainId: null,
    pages: info,
    pageOf: pageIndex(pages),
    claims: [...rowIds, ...ctx.hosts, ...ctx.pins, ...onPage],
    layerOf: (id) => (rowSet.has(id) ? "high" : guestLayer),
    empty: null,
  };
}

// ---------------------------------------------------------------- output

function decodeList(ctx: Context, placement: Placement, platform: LayoutPlatform): DecodeClaim[] {
  const cap = platform === "phone" ? PHONE_DECODE_CAP : Number.POSITIVE_INFINITY;
  const seen = new Set<string>();
  const claims: DecodeClaim[] = [];
  for (const id of placement.claims) {
    if (claims.length >= cap) break;
    if (seen.has(id) || id === ctx.selfId || ctx.byId.get(id)?.hasVideo !== true) continue;
    seen.add(id);
    claims.push({ id, layer: placement.layerOf(id) });
  }
  return claims;
}

function videoOf(ctx: Context, id: string, decoded: ReadonlyMap<string, SimulcastLayer>): TileVideo {
  const hasVideo = ctx.byId.get(id)?.hasVideo === true;
  if (!hasVideo) return "off";
  if (id === ctx.selfId) return "self";
  return decoded.has(id) ? "live" : "paused";
}

function radiusOf(slot: Slot, mode: LayoutOutput["mode"]): TileRadius {
  if (mode === "speaker" && slot.role === "main") return "xl";
  return slot.box.width < SMALL_TILE_WIDTH ? "md" : "lg";
}

const unique = (ids: readonly string[]) => [...new Set(ids)];

/** Repeated ids keep their first occurrence, so no person gets two tiles. */
function dedupeInput(input: LayoutInput): LayoutInput {
  const seen = new Set<string>();
  const people = input.people.filter((p) => !seen.has(p.id) && seen.add(p.id) !== undefined);
  const viewer = { ...input.viewer, pins: unique(input.viewer.pins.slice().reverse()).reverse() };
  return { ...input, people, viewer, spotlight: unique(input.spotlight) };
}

/**
 * Lay the room out. Pure; call it again whenever an input changes. Ids are
 * expected to be unique; a repeated id keeps its first occurrence (for pins,
 * its latest). Boxes with no area are dropped, so a stage too small to hold
 * a tile returns none.
 */
export function layoutRoom(rawInput: LayoutInput): LayoutOutput {
  const input = dedupeInput(rawInput);
  const stage: Size = {
    width: Number.isFinite(input.stage.width) ? Math.max(0, Math.floor(input.stage.width)) : 0,
    height: Number.isFinite(input.stage.height) ? Math.max(0, Math.floor(input.stage.height)) : 0,
  };
  const tier = tierFor(stage);
  if (input.people.length === 0) {
    return {
      tier,
      platform: input.platform,
      mode: "alone",
      tiles: [],
      filmstrip: null,
      pages: null,
      pageBand: null,
      decode: [],
      offPageSpeaker: null,
      empty: "alone",
    };
  }
  const byId = new Map(input.people.map((p) => [p.id, p]));
  const selfId = input.viewer.selfId;
  const present = (id: string) => byId.has(id);
  const ctx: Context = {
    stage,
    tier,
    shape: shapeFor(stage, tier),
    clamp: clampFor(tier),
    selfId,
    people: input.people,
    byId,
    hosts: input.people.filter((p) => p.role !== "guest").map((p) => p.id),
    pins: input.viewer.pins.filter((id) => present(id) && id !== selfId).slice(-PIN_LIMIT[input.platform]),
    spotlight: input.spotlight
      .filter((id) => byId.get(id)?.role === "guest")
      .slice(0, SPOTLIGHT_LIMIT),
    viewer: input.viewer,
    input,
  };

  const othersShown = shownIds(ctx, input.people.map((p) => p.id)).filter((id) => id !== selfId);
  let placement: Placement;
  if (input.people.length <= 2) {
    placement = layoutDuoOrAlone(ctx);
  } else if (othersShown.length === 0) {
    const [box] = duoBoxes(ctx, 1);
    placement = {
      mode: "alone",
      slots: input.viewer.hideSelf || !byId.has(selfId) ? [] : [{ id: selfId, role: "main", box: box! }],
      filmstrip: null,
      mainId: null,
      pages: null,
      pageOf: new Map(),
      claims: [],
      layerOf: () => "high",
      empty: input.viewer.hideNoVideo ? "no-video" : "alone",
    };
  } else if (input.view === "speaker") {
    placement = layoutSpeaker(ctx);
  } else if (input.view === "stage") {
    placement = layoutHosts(ctx);
  } else {
    placement = layoutGrid(ctx);
  }

  const decode = stage.width > 0 && stage.height > 0 ? decodeList(ctx, placement, input.platform) : [];
  const decoded = new Map(decode.map((c) => [c.id, c.layer]));
  const tiles: Tile[] = placement.slots
    // A stage too small for a box leaves the slot without one (duoBoxes on a 0 x 0 stage).
    .filter((slot) => slot.box !== undefined && slot.box.width > 0 && slot.box.height > 0)
    .map((slot) => ({
    ...slot.box,
    id: slot.id,
    role: slot.role,
    radius: radiusOf(slot, placement.mode),
    video: videoOf(ctx, slot.id, decoded),
    layer: decoded.get(slot.id) ?? null,
  }));

  let filmstrip: Filmstrip | null = null;
  if (placement.filmstrip) {
    const strip = placement.filmstrip;
    const pitch = strip.tile.width + GAP;
    const people: FilmstripItem[] = strip.ids.map((id, i) => ({
      kind: "person",
      id,
      x: i * pitch,
      showsAvatar: id === placement.mainId,
      video: videoOf(ctx, id, decoded),
      layer: id === placement.mainId ? null : decoded.get(id) ?? null,
    }));
    filmstrip = {
      box: strip.box,
      tile: strip.tile,
      first: strip.first,
      visibleCount: strip.visibleCount,
      items: [...people, { kind: "see-everyone", x: strip.ids.length * pitch }],
    };
  }

  const chip = input.chipSpeakerId;
  const chipPage = chip === null ? undefined : placement.pageOf.get(chip);
  const offPageSpeaker =
    placement.pages && chip !== null && chipPage !== undefined && chipPage !== placement.pages.current
      ? { id: chip, page: chipPage }
      : null;

  return {
    tier,
    platform: input.platform,
    mode: placement.mode,
    tiles,
    filmstrip,
    pages: placement.pages,
    pageBand: placement.pages
      ? { x: 0, y: stage.height - PAGE_CONTROLS_HEIGHT, width: stage.width, height: PAGE_CONTROLS_HEIGHT }
      : null,
    decode,
    offPageSpeaker,
    empty: placement.empty,
  };
}

// ---------------------------------------------------------------- default view

export interface DefaultViewInput {
  /** The person's own saved choice. */
  readonly saved: ViewName | null;
  /** The host's "Use this view for everyone" for this Lynk. */
  readonly hostDefault: ViewName | null;
  readonly isEvent: boolean;
  readonly hasCohost: boolean;
  readonly tier: Tier;
  /** People in the Lynk. */
  readonly count: number;
  /** The view this returned last time, for the 6-person dead band. */
  readonly previous: ViewName | null;
}

/** Compact stages switch to Speaker at this many people... */
export const SPEAKER_DEFAULT_MIN_PEOPLE = 7;
/** ...and back to Grid only at this many or fewer. */
export const GRID_DEFAULT_MAX_PEOPLE = 5;

/**
 * The view for a person who opens the room, first rule that applies
 * (03-system.md section 4, "Defaults"). `source` drives the View sheet
 * subtitle "The host chose this view".
 */
export function resolveView(input: DefaultViewInput): { view: ViewName; source: "saved" | "host" | "auto" } {
  if (input.saved) return { view: input.saved, source: "saved" };
  if (input.hostDefault) return { view: input.hostDefault, source: "host" };
  if (input.isEvent || input.hasCohost) return { view: "stage", source: "auto" };
  if (input.tier === "compact") {
    if (input.count >= SPEAKER_DEFAULT_MIN_PEOPLE) return { view: "speaker", source: "auto" };
    if (input.count > GRID_DEFAULT_MAX_PEOPLE && input.previous === "speaker") return { view: "speaker", source: "auto" };
  }
  return { view: "grid", source: "auto" };
}
