import { create } from "zustand";

interface StoryEditorWebState {
  /** Id of the WS-4 "Tags" sticker whose value sub-panel is open; null shows the grid. */
  ws4ActiveTagId: string | null;
  ws4EventQuery: string;
  ws4MentionQuery: string;
  ws4LinkRaw: string;
  setWs4ActiveTagId: (v: string | null) => void;
  setWs4EventQuery: (v: string) => void;
  setWs4MentionQuery: (v: string) => void;
  setWs4LinkRaw: (v: string) => void;
  reset: () => void;
}

const initialStoryEditorWebState = {
  ws4ActiveTagId: null as string | null,
  ws4EventQuery: "",
  ws4MentionQuery: "",
  ws4LinkRaw: "",
};

/** Sticker panel UI for the web story editor (one panel is mounted at a time). */
export const useStoryEditorWebStore = create<StoryEditorWebState>((set) => ({
  ...initialStoryEditorWebState,
  setWs4ActiveTagId: (v) => set({ ws4ActiveTagId: v }),
  setWs4EventQuery: (v) => set({ ws4EventQuery: v }),
  setWs4MentionQuery: (v) => set({ ws4MentionQuery: v }),
  setWs4LinkRaw: (v) => set({ ws4LinkRaw: v }),
  reset: () => set(initialStoryEditorWebState),
}));
