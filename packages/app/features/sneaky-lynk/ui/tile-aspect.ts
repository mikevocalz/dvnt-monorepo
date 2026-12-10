/**
 * Tile shape and video fit for the Sneaky Lynk room (spec WS-2, 03-system
 * section 3, "Shape and radius" and "Video fit").
 *
 * Shape follows the stage box, not the device:
 *   - a stage under 700 wide (a phone) keeps every tile between 3:4 and 1:1,
 *     so guests are portrait or square, the way people hold phones;
 *   - a stage 700 wide or more (tablet, desktop) keeps every tile between 4:3
 *     and 16:9.
 *
 * The names match `room-layout.ts` in the WS-3b layout module (PR #349), so
 * that module can take over these clamps without a rename. Until it is wired
 * into the screens, native-stage-layout.ts and guest-gallery-layout.ts apply
 * them through `clampSize`.
 *
 * Video always covers its tile. A viewer can ask to see one person's whole
 * picture instead ("Show whole picture"), which switches that tile to contain.
 */

import { TABLET_MIN_WIDTH } from "./stage-layout.ts";

/** An aspect ratio as whole numbers, so comparisons stay exact. */
export interface Ratio {
  readonly w: number;
  readonly h: number;
}

export interface AspectClamp {
  readonly min: Ratio;
  readonly max: Ratio;
}

export interface TileSize {
  width: number;
  height: number;
}

/** Phone stages: portrait 3:4 up to square. */
export const COMPACT_CLAMP: AspectClamp = { min: { w: 3, h: 4 }, max: { w: 1, h: 1 } };
/** Tablet and desktop stages: 4:3 up to 16:9. */
export const REGULAR_CLAMP: AspectClamp = { min: { w: 4, h: 3 }, max: { w: 16, h: 9 } };

/** The clamp for a stage box of this width. */
export function clampForStageWidth(stageWidth: number): AspectClamp {
  return Number.isFinite(stageWidth) && stageWidth >= TABLET_MIN_WIDTH ? REGULAR_CLAMP : COMPACT_CLAMP;
}

/**
 * The largest box inside width x height that holds the clamp. Sizes are
 * floored, and the side the clamp derives is floored from the other side, so
 * rounding never pushes a box outside its clamp.
 */
export function clampSize(width: number, height: number, clamp: AspectClamp): TileSize {
  let w = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
  let h = Number.isFinite(height) ? Math.max(0, Math.floor(height)) : 0;
  if (w * clamp.max.h > h * clamp.max.w) w = Math.floor((h * clamp.max.w) / clamp.max.h);
  // Flooring the width can drop a few-point box under the lower bound (8 x 1
  // becomes 1 x 1 against 16:9, which is under 4:3), so the lower bound is
  // checked after the upper one rather than instead of it.
  if (w * clamp.min.h < h * clamp.min.w) h = Math.floor((w * clamp.min.h) / clamp.min.w);
  if (w === 0 || h === 0) return { width: 0, height: 0 };
  return { width: w, height: h };
}

/** True when a non-empty box sits inside the clamp. Empty boxes pass. */
export function holdsClamp(size: TileSize, clamp: AspectClamp): boolean {
  if (size.width <= 0 || size.height <= 0) return true;
  return size.width * clamp.min.h >= size.height * clamp.min.w &&
    size.width * clamp.max.h <= size.height * clamp.max.w;
}

export type VideoObjectFit = "cover" | "contain";

/**
 * Cover, always, unless this viewer chose "Show whole picture" for the person.
 * Every RTCView passes the result explicitly: the native Android view falls
 * back to aspect-fit when objectFit is absent (react-native-webrtc
 * WebRTCView.java DEFAULT_SCALING_TYPE = SCALE_ASPECT_FIT), while iOS falls
 * back to cover, so leaving it out gives the two platforms different pictures.
 */
export function videoObjectFit(showWholePicture: boolean): VideoObjectFit {
  return showWholePicture ? "contain" : "cover";
}

/** The viewer's "Show whole picture" choices, for one Lynk. */
export interface WholePictureState {
  roomId: string | null;
  personIds: readonly string[];
}

export const EMPTY_WHOLE_PICTURE: WholePictureState = { roomId: null, personIds: [] };

/** Whether this viewer asked to see this person's whole picture in this Lynk. */
export function showsWholePicture(state: WholePictureState, roomId: string, personId: string): boolean {
  return state.roomId === roomId && state.personIds.includes(personId);
}

/**
 * Flip one person's choice. The choice lasts for the rest of the Lynk:
 * entering a different Lynk starts from cover for everyone.
 */
export function toggleWholePicture(state: WholePictureState, roomId: string, personId: string): WholePictureState {
  const current = state.roomId === roomId ? state.personIds : [];
  return current.includes(personId)
    ? { roomId, personIds: current.filter((id) => id !== personId) }
    : { roomId, personIds: [...current, personId] };
}
