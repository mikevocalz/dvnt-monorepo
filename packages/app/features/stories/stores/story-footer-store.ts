import { createStore } from "zustand/vanilla";

type Updater<T> = T | ((prev: T) => T);

export interface StoryFooterState {
  replyText: string;
  isSending: boolean;
  isInputFocused: boolean;
  reactionCounts: Record<string, number>;
  showTally: boolean;
  setReplyText: (v: string) => void;
  setIsSending: (v: boolean) => void;
  setIsInputFocused: (v: boolean) => void;
  setReactionCounts: (v: Updater<Record<string, number>>) => void;
  setShowTally: (v: boolean) => void;
  reset: () => void;
}

function createInitialStoryFooterState() {
  return {
    replyText: "",
    isSending: false,
    isInputFocused: false,
    reactionCounts: {} as Record<string, number>,
    showTally: false,
  };
}

/** One store per mounted StoryFooter: the story list renders a footer for each story item. */
export function createStoryFooterStore() {
  return createStore<StoryFooterState>((set) => ({
    ...createInitialStoryFooterState(),
    setReplyText: (v) => set({ replyText: v }),
    setIsSending: (v) => set({ isSending: v }),
    setIsInputFocused: (v) => set({ isInputFocused: v }),
    setReactionCounts: (v) =>
      set((s) => ({
        reactionCounts: typeof v === "function" ? v(s.reactionCounts) : v,
      })),
    setShowTally: (v) => set({ showTally: v }),
    reset: () => set(createInitialStoryFooterState()),
  }));
}
