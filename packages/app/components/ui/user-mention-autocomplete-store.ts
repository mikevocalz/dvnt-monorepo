import { createStore } from "zustand";

/** Caret and suggestion-list state for one mention-aware text field. */
export interface MentionFieldState {
  cursorPosition: number;
  showSuggestions: boolean;
  setCursorPosition: (cursorPosition: number) => void;
  setShowSuggestions: (showSuggestions: boolean) => void;
}

export const createMentionFieldStore = () =>
  createStore<MentionFieldState>()((set) => ({
    cursorPosition: 0,
    showSuggestions: false,
    setCursorPosition: (cursorPosition) => set({ cursorPosition }),
    setShowSuggestions: (showSuggestions) => set({ showSuggestions }),
  }));
