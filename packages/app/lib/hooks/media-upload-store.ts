import { createStore } from "zustand";

/** Progress and error state for one useMediaUpload caller. */
export interface MediaUploadState {
  isUploading: boolean;
  isCompressing: boolean;
  progress: number;
  compressionProgress: number;
  error: string | null;
  statusMessage: string | null;
  setIsUploading: (isUploading: boolean) => void;
  setIsCompressing: (isCompressing: boolean) => void;
  setProgress: (progress: number) => void;
  setCompressionProgress: (compressionProgress: number) => void;
  setError: (error: string | null) => void;
  setStatusMessage: (statusMessage: string | null) => void;
  reset: () => void;
}

const idle = {
  isUploading: false,
  isCompressing: false,
  progress: 0,
  compressionProgress: 0,
  error: null,
  statusMessage: null,
};

export const createMediaUploadStore = () =>
  createStore<MediaUploadState>()((set) => ({
    ...idle,
    setIsUploading: (isUploading) => set({ isUploading }),
    setIsCompressing: (isCompressing) => set({ isCompressing }),
    setProgress: (progress) => set({ progress }),
    setCompressionProgress: (compressionProgress) => set({ compressionProgress }),
    setError: (error) => set({ error }),
    setStatusMessage: (statusMessage) => set({ statusMessage }),
    reset: () => set(idle),
  }));
