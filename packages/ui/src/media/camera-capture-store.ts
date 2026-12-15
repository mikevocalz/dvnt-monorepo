import { createStore } from 'zustand';

/** Shutter state for one mounted CameraCapture (native and web share it). */
export interface CameraCaptureState {
  ready: boolean;
  busy: boolean;
  error: string | null;
  setReady: (ready: boolean) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
}

export const createCameraCaptureStore = () =>
  createStore<CameraCaptureState>()((set) => ({
    ready: false,
    busy: false,
    error: null,
    setReady: (ready) => set({ ready }),
    setBusy: (busy) => set({ busy }),
    setError: (error) => set({ error }),
  }));
