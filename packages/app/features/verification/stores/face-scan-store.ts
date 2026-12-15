import { create } from "zustand";

interface CameraLayout {
  width: number;
  height: number;
}

interface FaceScanState {
  capturedUri: string | null;
  busy: boolean;
  isScanning: boolean;
  scanProgress: number;
  cameraLayout: CameraLayout;

  setCapturedUri: (v: string | null) => void;
  setBusy: (v: boolean) => void;
  setIsScanning: (v: boolean) => void;
  setScanProgress: (v: number) => void;
  setCameraLayout: (v: CameraLayout) => void;
  reset: () => void;
}

const createInitialFaceScanState = () => ({
  capturedUri: null as string | null,
  busy: false,
  isScanning: false,
  scanProgress: 0,
  cameraLayout: { width: 0, height: 0 },
});

/**
 * Draft state for the selfie tab. The captured selfie stays here until the
 * user confirms it; only the persisted copy goes to useVerificationStore.
 */
export const useFaceScanStore = create<FaceScanState>((set) => ({
  ...createInitialFaceScanState(),

  setCapturedUri: (v) => set({ capturedUri: v }),
  setBusy: (v) => set({ busy: v }),
  setIsScanning: (v) => set({ isScanning: v }),
  setScanProgress: (v) => set({ scanProgress: v }),
  setCameraLayout: (v) => set({ cameraLayout: v }),
  reset: () => set(createInitialFaceScanState()),
}));
