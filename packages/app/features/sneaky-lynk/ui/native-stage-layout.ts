import {
  HOST_STAGE_MAX_WIDTH,
  HOST_TILE_GAP,
  TABLET_MIN_WIDTH,
  type HostStageLayout,
} from "./stage-layout.ts";
import { clampForStageWidth, clampSize, COMPACT_CLAMP, type AspectClamp } from "./tile-aspect.ts";

const OUTER_PADDING = 12;
const GAP = 8;
export const NATIVE_CROWD_HEADER_HEIGHT = 32;
const MIN_CROWD_TILE_HEIGHT = 96;
/** Tallest crowd tile: phones (3:4 portrait) and tablets (4:3 landscape). */
const MAX_PORTRAIT_CROWD_HEIGHT = 240;
const MAX_LANDSCAPE_CROWD_HEIGHT = 180;

/**
 * Host tiles held to the stage's aspect clamp (spec WS-2): one host takes the
 * largest clamped box in the host area, two split it. A phone stage gives
 * portrait or square hosts, a tablet stage landscape ones. Tablets keep the
 * hero inside HOST_STAGE_MAX_WIDTH. The caller centres the stage box.
 */
function clampedHosts(hostCount: number, width: number, height: number, clamp: AspectClamp): HostStageLayout {
  const count = Math.max(0, Math.min(2, Math.floor(hostCount)));
  const boxWidth = width >= TABLET_MIN_WIDTH ? Math.min(width, HOST_STAGE_MAX_WIDTH) : width;
  const gap = count === 2 ? HOST_TILE_GAP : 0;
  const tile = clampSize(count === 2 ? (boxWidth - gap) / 2 : boxWidth, height, clamp);
  if (count === 0) return { stage: tile, tiles: [], gap: 0 };
  return {
    stage: { width: tile.width * count + gap, height: tile.height },
    tiles: Array.from({ length: count }, () => ({ ...tile })),
    gap,
  };
}

export interface NativeRoomStageLayout {
  sideBySide: boolean;
  duo: boolean;
  hostRegionWidth: number;
  hostRegionHeight: number;
  host: HostStageLayout;
  crowdRegionWidth: number;
  crowdRegionHeight: number;
  crowdViewportHeight: number;
  crowdColumns: number;
  tileWidth: number;
  tileHeight: number;
  gap: number;
}

/**
 * @deprecated Use `layoutRoom` from room-layout.ts. Kept until the app room
 * screen moves onto it.
 *
 * Work only with the stage space left AFTER the header and controls. A short
 * landscape stage puts the focus beside the crowd, preserving useful faces
 * instead of squeezing two rows underneath a screen-height-sized hero.
 */
export function nativeRoomStageLayout(
  width: number,
  height: number,
  hostCount: number,
  attendeeCount: number,
): NativeRoomStageLayout {
  const safeWidth = Math.max(0, Number.isFinite(width) ? width : 0);
  const safeHeight = Math.max(0, Number.isFinite(height) ? height : 0);
  const gap = Math.min(GAP, safeWidth, safeHeight);
  const hasCrowd = attendeeCount > 0;
  const duo = hostCount === 1 && attendeeCount === 1;
  if (duo) {
    const sideBySide = safeWidth > safeHeight * 1.2;
    const regionWidth = sideBySide ? Math.max(0, (safeWidth - gap) / 2) : safeWidth;
    const maxHeight = sideBySide ? safeHeight : Math.max(0, Math.floor((safeHeight - gap) / 2));
    const hostWidth = Math.max(0, regionWidth - OUTER_PADDING * 2);
    const host = clampedHosts(1, hostWidth, maxHeight, clampForStageWidth(safeWidth));
    return {
      duo,
      sideBySide,
      hostRegionWidth: regionWidth,
      hostRegionHeight: host.stage.height,
      host,
      crowdRegionWidth: regionWidth,
      crowdRegionHeight: host.stage.height,
      crowdViewportHeight: host.stage.height,
      crowdColumns: 1,
      tileWidth: host.stage.width,
      tileHeight: host.stage.height,
      gap,
    };
  }
  const sideBySide = hasCrowd && safeHeight < 300 && safeWidth > safeHeight * 1.2;
  const hostRegionWidth = sideBySide ? Math.max(0, Math.floor((safeWidth - gap) * 0.44)) : safeWidth;
  const hostRegionHeight = sideBySide
    ? safeHeight
    : Math.max(0, Math.min(
        Math.round(safeHeight * (hasCrowd ? 0.44 : 0.65)),
        hasCrowd ? safeHeight - gap - NATIVE_CROWD_HEADER_HEIGHT - MIN_CROWD_TILE_HEIGHT : safeHeight,
      ));
  const clamp = clampForStageWidth(safeWidth);
  const hostWidth = Math.max(0, hostRegionWidth - OUTER_PADDING * 2);
  const host = clampedHosts(hostCount, hostWidth, hostRegionHeight, clamp);
  // Use actual aspect-constrained hero height, never reserve a phantom block.
  const resolvedHostHeight = sideBySide ? safeHeight : host.stage.height;
  const crowdRegionWidth = sideBySide ? Math.max(0, safeWidth - hostRegionWidth - gap) : safeWidth;
  const crowdRegionHeight = sideBySide ? safeHeight : Math.max(0, safeHeight - resolvedHostHeight - gap);
  const crowdViewportHeight = Math.max(0, crowdRegionHeight - NATIVE_CROWD_HEADER_HEIGHT);
  const contentWidth = Math.max(0, crowdRegionWidth - OUTER_PADDING * 2);
  const fittingColumns = Math.max(1, Math.min(4, Math.floor((contentWidth + gap) / (136 + gap))));
  const cellWidth = Math.max(0, Math.floor((contentWidth - gap * (fittingColumns - 1)) / fittingColumns));
  // Phones: portrait 3:4, falling back toward square when the crowd area is
  // short. Tablets: landscape 4:3. Either way the clamp has the last word.
  const portrait = clamp === COMPACT_CLAMP;
  const wantedHeight = portrait
    ? Math.min(MAX_PORTRAIT_CROWD_HEIGHT, Math.floor((cellWidth * 4) / 3))
    : Math.min(MAX_LANDSCAPE_CROWD_HEIGHT, Math.max(MIN_CROWD_TILE_HEIGHT, Math.round(cellWidth * 0.75)));
  const crowdTile = clampSize(cellWidth, Math.min(wantedHeight, Math.max(0, crowdViewportHeight - gap)), clamp);
  const tileWidth = crowdTile.width;
  const tileHeight = crowdTile.height;
  // A short crowd area narrows the clamped tile below its cell. The stage lays
  // tiles out by wrapping, so count the columns those narrower tiles fill.
  const crowdColumns = tileWidth > 0 && tileWidth < cellWidth
    ? Math.max(fittingColumns, Math.floor((contentWidth + gap) / (tileWidth + gap)))
    : fittingColumns;
  return {
    duo,
    sideBySide,
    hostRegionWidth,
    hostRegionHeight: resolvedHostHeight,
    host,
    crowdRegionWidth,
    crowdRegionHeight,
    crowdViewportHeight,
    crowdColumns,
    tileWidth,
    tileHeight,
    gap,
  };
}
