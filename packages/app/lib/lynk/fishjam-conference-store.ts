import { createStore } from "zustand";

/** One capture device (camera or microphone) in a mounted conference. */
export interface CaptureState {
  preview: MediaStream | null;
  published: boolean;
  error: string | null;
  setPreview: (preview: MediaStream | null) => void;
  setPublished: (published: boolean) => void;
  setError: (error: string | null) => void;
}

export const createCaptureStore = () =>
  createStore<CaptureState>()((set) => ({
    preview: null,
    published: false,
    error: null,
    setPreview: (preview) => set({ preview }),
    setPublished: (published) => set({ published }),
    setError: (error) => set({ error }),
  }));

/** Room-level UI state of one mounted conference runtime. */
export interface ConferenceRuntimeState {
  visible: boolean;
  cameraEnabled: boolean;
  micEnabled: boolean;
  connectionError: string | null;
  refreshingGrant: boolean;
  ended: boolean;
  /** Bumped to re-request a device after a capture error. */
  cameraRetry: number;
  micRetry: number;
  audioBlocked: boolean;
  setVisible: (visible: boolean) => void;
  setCameraEnabled: (cameraEnabled: boolean) => void;
  setMicEnabled: (micEnabled: boolean) => void;
  setConnectionError: (connectionError: string | null) => void;
  setRefreshingGrant: (refreshingGrant: boolean) => void;
  setEnded: (ended: boolean) => void;
  retryCamera: () => void;
  retryMic: () => void;
  setAudioBlocked: (audioBlocked: boolean) => void;
}

export const createConferenceRuntimeStore = (visible: boolean) =>
  createStore<ConferenceRuntimeState>()((set) => ({
    visible,
    cameraEnabled: false,
    micEnabled: false,
    connectionError: null,
    refreshingGrant: false,
    ended: false,
    cameraRetry: 0,
    micRetry: 0,
    audioBlocked: false,
    setVisible: (next) => set({ visible: next }),
    setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
    setMicEnabled: (micEnabled) => set({ micEnabled }),
    setConnectionError: (connectionError) => set({ connectionError }),
    setRefreshingGrant: (refreshingGrant) => set({ refreshingGrant }),
    setEnded: (ended) => set({ ended }),
    retryCamera: () => set((s) => ({ cameraRetry: s.cameraRetry + 1 })),
    retryMic: () => set((s) => ({ micRetry: s.micRetry + 1 })),
    setAudioBlocked: (audioBlocked) => set({ audioBlocked }),
  }));
