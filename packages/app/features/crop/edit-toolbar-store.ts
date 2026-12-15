import { create } from "zustand";

export type ToolMode = "none" | "straighten" | "resize";

/**
 * Which secondary panel the crop editor toolbar shows. The toolbar mounts once
 * on the crop preview screen and resets on unmount, so each edit session opens
 * with no panel expanded.
 */
interface EditToolbarState {
  toolMode: ToolMode;
  /** Tapping the active tool closes it; tapping another switches to it. */
  toggleTool: (mode: ToolMode) => void;
  reset: () => void;
}

export const useEditToolbarStore = create<EditToolbarState>((set) => ({
  toolMode: "none",
  toggleTool: (mode) =>
    set((s) => ({ toolMode: s.toolMode === mode ? "none" : mode })),
  reset: () => set({ toolMode: "none" }),
}));
