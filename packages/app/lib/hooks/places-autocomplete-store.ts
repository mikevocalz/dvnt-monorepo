import { createStore } from "zustand";

/** Search state for one usePlacesAutocomplete caller; `Prediction` is its row type. */
export interface PlacesAutocompleteState<Prediction> {
  input: string;
  predictions: Prediction[];
  isLoading: boolean;
  isSelecting: boolean;
  error: string | null;
  showDropdown: boolean;
  setInput: (input: string) => void;
  setPredictions: (predictions: Prediction[]) => void;
  setIsLoading: (isLoading: boolean) => void;
  setIsSelecting: (isSelecting: boolean) => void;
  setError: (error: string | null) => void;
  setShowDropdown: (showDropdown: boolean) => void;
}

export const createPlacesAutocompleteStore = <Prediction>(input: string) =>
  createStore<PlacesAutocompleteState<Prediction>>()((set) => ({
    input,
    predictions: [],
    isLoading: false,
    isSelecting: false,
    error: null,
    showDropdown: false,
    setInput: (next) => set({ input: next }),
    setPredictions: (predictions) => set({ predictions }),
    setIsLoading: (isLoading) => set({ isLoading }),
    setIsSelecting: (isSelecting) => set({ isSelecting }),
    setError: (error) => set({ error }),
    setShowDropdown: (showDropdown) => set({ showDropdown }),
  }));
