import { createStore } from "zustand/vanilla";

type Updater<T> = T | ((prev: T) => T);

export interface NavItemMetrics {
  x: number;
  width: number;
}

export interface GlassHeaderState {
  glassOn: boolean;
  navMetrics: NavItemMetrics[];
  menuOpen: boolean;
  setGlassOn: (v: Updater<boolean>) => void;
  setNavMetrics: (v: Updater<NavItemMetrics[]>) => void;
  setMenuOpen: (v: boolean) => void;
}

/**
 * One store per mounted GlassHeader (GlassHeader.tsx and GlassHeader.web.tsx).
 * The web header is persistent chrome that the SiteChrome error boundary can
 * remount, and its initial glass state comes from the first render's props,
 * so each mount gets a fresh store seeded with that value.
 */
export function createGlassHeaderStore(initialGlassOn: boolean) {
  return createStore<GlassHeaderState>((set) => ({
    glassOn: initialGlassOn,
    navMetrics: [],
    menuOpen: false,
    setGlassOn: (v) =>
      set((s) => ({ glassOn: typeof v === "function" ? v(s.glassOn) : v })),
    setNavMetrics: (v) =>
      set((s) => ({
        navMetrics: typeof v === "function" ? v(s.navMetrics) : v,
      })),
    setMenuOpen: (v) => set({ menuOpen: v }),
  }));
}
