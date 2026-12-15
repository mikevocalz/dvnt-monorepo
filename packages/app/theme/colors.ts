import { Platform } from "react-native"

import { SEMANTIC_PALETTE } from "./palette"

// DVNT is dark-only: `light` and `dark` carry the same semantic colours, which
// come from the design tokens (./palette). Only the platform greys differ.

const IOS_SYSTEM_COLORS = {
  white: "rgb(255, 255, 255)",
  black: "rgb(0, 0, 0)",
  light: {
    grey6: "rgb(242, 242, 247)",
    grey5: "rgb(230, 230, 235)",
    grey4: "rgb(210, 210, 215)",
    grey3: "rgb(199, 199, 204)",
    grey2: "rgb(175, 176, 180)",
    grey: "rgb(142, 142, 147)",
    ...SEMANTIC_PALETTE,
  },
  dark: {
    grey6: "rgb(21, 21, 24)",
    grey5: "rgb(40, 40, 42)",
    grey4: "rgb(55, 55, 57)",
    grey3: "rgb(70, 70, 73)",
    grey2: "rgb(99, 99, 102)",
    grey: "rgb(142, 142, 147)",
    ...SEMANTIC_PALETTE,
  },
} as const

const ANDROID_COLORS = {
  white: "rgb(255, 255, 255)",
  black: "rgb(0, 0, 0)",
  light: {
    grey6: "rgb(249, 249, 255)",
    grey5: "rgb(215, 217, 228)",
    grey4: "rgb(193, 198, 215)",
    grey3: "rgb(113, 119, 134)",
    grey2: "rgb(65, 71, 84)",
    grey: "rgb(24, 28, 35)",
    ...SEMANTIC_PALETTE,
  },
  dark: {
    grey6: "rgb(16, 19, 27)",
    grey5: "rgb(39, 42, 50)",
    grey4: "rgb(49, 53, 61)",
    grey3: "rgb(54, 57, 66)",
    grey2: "rgb(139, 144, 160)",
    grey: "rgb(193, 198, 215)",
    ...SEMANTIC_PALETTE,
  },
} as const

const COLORS = Platform.OS === "ios" ? IOS_SYSTEM_COLORS : ANDROID_COLORS

export { COLORS }
