import { createStore, type StoreApi } from "zustand/vanilla";
import type { PreviewState } from "../hooks/useCameraPreview.web";

export interface CameraPreview {
  state: PreviewState;
  stream: MediaStream | null;
  message: string | null;
}

/** One `useCameraPreview` call's preview and its retry counter. */
export interface CameraPreviewState {
  preview: CameraPreview;
  /** Bumped by `retry` to request the camera again. */
  revision: number;
  setPreview: (preview: CameraPreview) => void;
  bumpRevision: () => void;
  reset: () => void;
}

const offPreview = (enabled: boolean): CameraPreview => ({ state: enabled ? "requesting" : "off", stream: null, message: null });

/** `enabled` is the hook's first-render value: an enabled preview starts as
 *  "requesting", never flashing "off" before its effect runs. */
export function createCameraPreviewStore(enabled: boolean): StoreApi<CameraPreviewState> {
  return createStore<CameraPreviewState>()((set) => ({
    preview: offPreview(enabled),
    revision: 0,
    setPreview: (preview) => set({ preview }),
    bumpRevision: () => set((s) => ({ revision: s.revision + 1 })),
    reset: () => set({ preview: offPreview(enabled), revision: 0 }),
  }));
}
