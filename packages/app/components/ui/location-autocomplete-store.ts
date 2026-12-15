import { createStore } from "zustand";

/**
 * Search state for one mounted location field. A form can hold more than one
 * (venue and a second address), so each field creates its own store.
 * `Place`, `Recent` and `Current` are the field's own row types.
 */
export interface LocationFieldState<Place, Recent = never, Current = never> {
  query: string;
  predictions: Place[];
  recentLocations: Recent[];
  currentLocation: Current | null;
  isLoading: boolean;
  isLoadingLocation: boolean;
  showDropdown: boolean;
  locationBlocked: { canOpenSettings: boolean } | null;
  googleApiUnavailable: boolean;
  setQuery: (query: string) => void;
  setPredictions: (predictions: Place[]) => void;
  setRecentLocations: (recentLocations: Recent[]) => void;
  setCurrentLocation: (currentLocation: Current | null) => void;
  setIsLoading: (isLoading: boolean) => void;
  setIsLoadingLocation: (isLoadingLocation: boolean) => void;
  setShowDropdown: (showDropdown: boolean) => void;
  setLocationBlocked: (locationBlocked: { canOpenSettings: boolean } | null) => void;
  setGoogleApiUnavailable: (googleApiUnavailable: boolean) => void;
}

export const createLocationFieldStore = <Place, Recent = never, Current = never>(
  query: string,
  googleApiUnavailable = false,
) =>
  createStore<LocationFieldState<Place, Recent, Current>>()((set) => ({
    query,
    predictions: [],
    recentLocations: [],
    currentLocation: null,
    isLoading: false,
    isLoadingLocation: false,
    showDropdown: false,
    locationBlocked: null,
    googleApiUnavailable,
    setQuery: (next) => set({ query: next }),
    setPredictions: (predictions) => set({ predictions }),
    setRecentLocations: (recentLocations) => set({ recentLocations }),
    setCurrentLocation: (currentLocation) => set({ currentLocation }),
    setIsLoading: (isLoading) => set({ isLoading }),
    setIsLoadingLocation: (isLoadingLocation) => set({ isLoadingLocation }),
    setShowDropdown: (showDropdown) => set({ showDropdown }),
    setLocationBlocked: (locationBlocked) => set({ locationBlocked }),
    setGoogleApiUnavailable: (next) => set({ googleApiUnavailable: next }),
  }));
