/**
 * Web room geometry for a host above swipeable pages of guests.
 *
 * Every box holds the stage's aspect clamp (spec WS-2, tile-aspect.ts): a
 * stage under 700 wide keeps the host and guests between 3:4 and 1:1, a wider
 * stage between 4:3 and 16:9. Video covers each box, so the box is the picture.
 */
import { clampForStageWidth, clampSize, type AspectClamp } from "./tile-aspect.ts";

const GAP = 8;
const MAX_WIDTH = 1280;
/** Narrowest guest tile that still shows a face and a name label. */
const MIN_TILE_WIDTH = 140;
const MAX_COLUMNS = 4;
const CAMERA_ASPECT = 4 / 3;
const TWO_ROW_HEIGHT = 200;
const PAGE_FOOTER = 44;
/**
 * On a short stage, such as a phone on its side, an even split leaves the
 * focused person under 80px. The focus grows toward this height while the
 * guest row keeps at least GUEST_ROW_MIN, which still holds a name and a 44px
 * focus control. Taller stages already give the focus more than this.
 */
const SHORT_STAGE_FOCUS = 120;
const GUEST_ROW_MIN = 56;

export interface RoomGalleryLayout {
  width: number;
  host: { width: number; height: number };
  guestTop: number;
  guestHeight: number;
  columns: number;
  rows: number;
  pageSize: number;
  pageCount: number;
  tileWidth: number;
  tileHeight: number;
  contentHeight: number;
  footerHeight: number;
  gap: number;
}

/**
 * Pick the grid that shows the most guests on one page; among grids that show
 * the same number, the one whose clamped tiles hold the largest picture. Video
 * fills the whole tile, so the tile itself is what gets measured. Six guests on
 * a laptop become 3 + 3, four on a tablet 2 + 2, and a phone keeps 2 x 2.
 */
function guestGrid(width: number, guestHeight: number, gap: number, count: number, clamp: AspectClamp) {
  const maxColumns = Math.max(1, Math.min(MAX_COLUMNS, Math.floor((width + gap) / (MIN_TILE_WIDTH + gap))));
  const maxRows = guestHeight >= TWO_ROW_HEIGHT ? 2 : 1;
  let best = { columns: 1, rows: 1, shown: 0, picture: -1 };
  for (let rows = 1; rows <= maxRows; rows++) {
    for (let columns = 1; columns <= maxColumns; columns++) {
      const shown = Math.min(count, columns * rows);
      const tileWidth = (width - gap * (columns - 1)) / columns;
      const tileHeight = (guestHeight - gap * (rows - 1)) / rows;
      const framed = clampSize(Math.min(tileWidth, Math.max(MIN_TILE_WIDTH, tileHeight * CAMERA_ASPECT)), tileHeight, clamp);
      const picture = framed.width * framed.height;
      if (shown > best.shown || (shown === best.shown && picture > best.picture)) {
        best = { columns, rows, shown, picture };
      }
    }
  }
  return best;
}

/**
 * Height is the measured stage space, after the room header and control dock.
 *
 * @deprecated Use `layoutRoom` from room-layout.ts. Kept until the web room
 * screen moves onto it.
 */
export function roomGalleryLayout(
  availableWidth: number,
  availableHeight: number,
  guestCount: number,
): RoomGalleryLayout {
  const finite = (value: number) => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const width = Math.min(MAX_WIDTH, finite(availableWidth));
  const height = finite(availableHeight);
  const count = finite(guestCount);
  const footerHeight = count > 1 ? Math.min(PAGE_FOOTER, height) : 0;
  const contentHeight = Math.max(0, height - footerHeight);
  const gap = count > 0 ? Math.min(GAP, contentHeight) : 0;
  const evenSplit = Math.floor((contentHeight - gap) / 2);
  const portraitPhone = width < 600 && height > width;
  // Give the focused face more height on upright phones, while keeping two
  // rows available whenever the even split had room for them.
  const portraitFocus = portraitPhone && evenSplit >= TWO_ROW_HEIGHT
    ? Math.min(width, Math.round((contentHeight - gap) * 0.6), contentHeight - gap - TWO_ROW_HEIGHT)
    : 0;
  const hostHeight = count === 0 ? contentHeight
    : count === 1 ? evenSplit
    : Math.max(evenSplit, portraitFocus, Math.min(SHORT_STAGE_FOCUS, contentHeight - gap - GUEST_ROW_MIN));
  const clamp = clampForStageWidth(width);
  const host = clampSize(Math.min(width, Math.floor(hostHeight * (portraitPhone ? 1 : CAMERA_ASPECT))), hostHeight, clamp);
  const guestHeight = count > 0 ? Math.max(0, contentHeight - hostHeight - gap) : 0;
  const { columns, rows } = guestGrid(width, guestHeight, gap, count, clamp);
  const pageSize = columns * rows;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const cellHeight = Math.max(0, Math.floor((guestHeight - gap * (rows - 1)) / rows));
  const cellWidth = Math.floor((width - gap * (columns - 1)) / columns);
  // On very short stages keep enough width for the name and touch controls,
  // then let the clamp settle the shape. One guest mirrors the host's box.
  const framedWidth = Math.max(MIN_TILE_WIDTH, Math.floor(cellHeight * CAMERA_ASPECT));
  const tile = count === 1
    ? clampSize(Math.min(cellWidth, host.width), cellHeight, clamp)
    : clampSize(Math.max(0, Math.min(cellWidth, framedWidth)), cellHeight, clamp);
  const tileWidth = tile.width;
  const tileHeight = tile.height;
  return {
    width, host, guestTop: hostHeight + gap, guestHeight, columns, rows,
    pageSize, pageCount, tileWidth, tileHeight, contentHeight, footerHeight, gap,
  };
}

/** Flat positioning keeps each participant under one stable keyed parent. */
export function guestGalleryPosition(index: number, layout: RoomGalleryLayout) {
  const page = Math.floor(index / layout.pageSize);
  const slot = index % layout.pageSize;
  const column = slot % layout.columns;
  const row = Math.floor(slot / layout.columns);
  const rowWidth = layout.columns * layout.tileWidth + (layout.columns - 1) * layout.gap;
  const inset = Math.max(0, (layout.width - rowWidth) / 2);
  return {
    page,
    left: page * layout.width + inset + column * (layout.tileWidth + layout.gap),
    top: row * (layout.tileHeight + layout.gap),
  };
}

/** A departed final page must never leave the viewer on an empty screen. */
export function clampGalleryPage(page: number, pageCount: number): number {
  return Math.max(0, Math.min(Math.floor(page), Math.max(0, pageCount - 1)));
}
