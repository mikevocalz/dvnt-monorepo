import { createStore } from 'zustand';

export interface CropPoint {
  x: number;
  y: number;
}

/** Pan and zoom for one mounted ImageCropper. */
export interface ImageCropperState {
  crop: CropPoint;
  zoom: number;
  setCrop: (crop: CropPoint) => void;
  setZoom: (zoom: number) => void;
}

export const createImageCropperStore = () =>
  createStore<ImageCropperState>()((set) => ({
    crop: { x: 0, y: 0 },
    zoom: 1,
    setCrop: (crop) => set({ crop }),
    setZoom: (zoom) => set({ zoom }),
  }));
