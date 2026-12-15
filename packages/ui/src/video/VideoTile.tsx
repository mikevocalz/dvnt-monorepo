/**
 * VideoTile — the shared, transport-agnostic media tile for DVNT.
 *
 * One contract, two backends (resolved by Metro/web at build time):
 *   - `.web.tsx`   → MediaStream `<video>` OR avatar
 *   - `.native.tsx`→ `RTCView` stream OR avatar
 *
 * Lynk and call tiles (both Fishjam WebRTC) render through the SAME component.
 * Avatars in DVNT are rounded SQUARES, never circular.
 *
 * This base file is the TypeScript resolution target + the prop contract; the
 * platform files provide the real rendering.
 */

import type { VideoTileProps } from "./VideoTile.types";

export type { VideoTileProps } from "./VideoTile.types";

/**
 * Base implementation is intentionally inert — Metro/web always resolve a
 * platform file. Kept so bare `import { VideoTile } from "@dvnt/ui"` typechecks.
 */
export function VideoTile(_props: VideoTileProps): null {
  return null;
}
