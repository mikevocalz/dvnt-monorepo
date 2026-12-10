/**
 * Fold layouts for the navigation policy, from the reserved regions
 * `@nyc-tron/reserved-regions` reports. Pure, so the guard is tested without
 * a device.
 */
import { foldLayoutsFromRegions, type ReservedRegion } from "@nyc-tron/core/folds";

import type { FoldLayout } from "./adaptive-navigation.ts";

const NO_FOLDS: readonly FoldLayout[] = Object.freeze([]);

/**
 * The folds the placement policy sees.
 *
 * `moduleLinked` is the guard: a binary built without the native module
 * always gets no folds, whatever `regions` holds, so it resolves exactly as
 * it did before the module existed. With the module, only division regions
 * count; a camera occlusion (iOS) is not a fold.
 */
export function navigationFolds(
  regions: readonly ReservedRegion[],
  moduleLinked: boolean,
): readonly FoldLayout[] {
  if (!moduleLinked || regions.length === 0) return NO_FOLDS;
  const folds = foldLayoutsFromRegions(regions);
  return folds.length === 0 ? NO_FOLDS : folds;
}
