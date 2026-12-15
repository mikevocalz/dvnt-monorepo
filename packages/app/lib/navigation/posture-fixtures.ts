/**
 * The device postures the shell is specified against. A fixture is a window
 * width run through the real size-class resolver plus the device-family
 * flags, so the placement and shell-surface tests assert the same windows.
 */
import { windowSizeClassForWidth } from "../theme/layout.ts";
import {
  resolveAdaptiveNavigationPlacement,
  type AdaptiveNavigationPlacement,
  type ResolveAdaptiveNavigationPlacementInput,
} from "./adaptive-navigation.ts";

export interface PostureFixture {
  readonly name: string;
  readonly platform: "native" | "web";
  readonly placement: AdaptiveNavigationPlacement;
  readonly expected: Pick<AdaptiveNavigationPlacement, "position" | "menuInRail">;
}

const RAIL = { position: "right", menuInRail: true } as const;
const TABS = { position: "bottom", menuInRail: false } as const;
const SITE = { position: "top", menuInRail: false } as const;

const at = (
  width: number,
  patch: Partial<ResolveAdaptiveNavigationPlacementInput>,
): AdaptiveNavigationPlacement =>
  resolveAdaptiveNavigationPlacement({
    platform: "android",
    heightDp: 800,
    folds: [],
    isRTL: false,
    sizeClass: windowSizeClassForWidth(width),
    ...patch,
  });

export const POSTURE_FIXTURES: readonly PostureFixture[] = [
  { name: "iPhone portrait (390 wide)", platform: "native", placement: at(390, { platform: "ios", isTablet: false }), expected: TABS },
  { name: "iPhone landscape (844 wide, 390 high)", platform: "native", placement: at(844, { platform: "ios", isTablet: false, heightDp: 390 }), expected: TABS },
  { name: "Android phone portrait (412 wide)", platform: "native", placement: at(412, { isTablet: false }), expected: TABS },
  { name: "Android phone landscape (915 wide, 412 high)", platform: "native", placement: at(915, { isTablet: false, heightDp: 412 }), expected: TABS },
  { name: "Android phone in split-screen (412 wide)", platform: "native", placement: at(412, { isTablet: false, heightDp: 400 }), expected: TABS },
  { name: "foldable cover screen (Android, 360 wide)", platform: "native", placement: at(360, { isFoldable: true, isTablet: false }), expected: RAIL },
  {
    name: "foldable unfolded (Android, 841 wide, vertical hinge)",
    platform: "native",
    placement: at(841, {
      isFoldable: true,
      isTablet: false,
      folds: [{ orientation: "vertical", separating: true, x: 420, y: 0, width: 0, height: 900 }],
    }),
    expected: RAIL,
  },
  { name: "iPad full screen (1024 wide)", platform: "native", placement: at(1024, { platform: "ios", isTablet: true }), expected: RAIL },
  { name: "iPad Split View third (320 wide)", platform: "native", placement: at(320, { platform: "ios", isTablet: true }), expected: RAIL },
  { name: "Android tablet (600 wide)", platform: "native", placement: at(600, { isTablet: true }), expected: RAIL },
  { name: "web 320", platform: "web", placement: at(320, { platform: "web" }), expected: SITE },
  { name: "web 1440", platform: "web", placement: at(1440, { platform: "web" }), expected: SITE },
];
