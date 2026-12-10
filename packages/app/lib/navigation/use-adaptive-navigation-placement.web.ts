"use client";
/**
 * Web is website navigation at every browser width. The web shell
 * (`components/app-shell.web.tsx`) owns its own breakpoints; nothing here
 * may add a rail policy on top of them.
 */
import {
  websiteHeaderPlacement,
  type AdaptiveNavigationPlacement,
} from "./adaptive-navigation";

export function useAdaptiveNavigationPlacement(): AdaptiveNavigationPlacement {
  return websiteHeaderPlacement;
}
