import { create } from "zustand";

export type EditorCaptureMode = "idle" | "story-export";

interface EditorScreenState {
  /** Bumped while a stroke is drawn so the canvas picks up the ref-held live points. */
  liveStrokeTick: number;
  captureMode: EditorCaptureMode;
  isAutoCompletingTextOnly: boolean;
  bumpLiveStrokeTick: () => void;
  setCaptureMode: (v: EditorCaptureMode) => void;
  setIsAutoCompletingTextOnly: (v: boolean) => void;
  reset: () => void;
}

const initialEditorScreenState = {
  liveStrokeTick: 0,
  captureMode: "idle" as EditorCaptureMode,
  isAutoCompletingTextOnly: false,
};

export const useEditorScreenStore = create<EditorScreenState>((set) => ({
  ...initialEditorScreenState,
  bumpLiveStrokeTick: () =>
    set((s) => ({ liveStrokeTick: s.liveStrokeTick + 1 })),
  setCaptureMode: (v) => set({ captureMode: v }),
  setIsAutoCompletingTextOnly: (v) => set({ isAutoCompletingTextOnly: v }),
  reset: () => set(initialEditorScreenState),
}));
