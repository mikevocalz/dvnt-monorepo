import { createStore } from "zustand";

export interface StorySelection {
  viewSession: number;
  groupIndex: number;
  index: number;
}

export interface FloatingEmoji {
  id: number;
  emoji: string;
}

/**
 * Local UI state of the mounted web story overlay: which segment of the
 * current group is playing, the reply composer and the transient panels.
 */
export interface StoryViewerOverlayState {
  mounted: boolean;
  selection: StorySelection;
  deleteConfirmation: string | null;
  replyText: string;
  sendingReply: boolean;
  composerFocused: boolean;
  showViewers: boolean;
  floatingEmojis: FloatingEmoji[];
  showTags: boolean;
  muted: boolean;
  size: { w: number; h: number };
  setMounted: (mounted: boolean) => void;
  setSelection: (selection: StorySelection) => void;
  setDeleteConfirmation: (deleteConfirmation: string | null) => void;
  setReplyText: (replyText: string) => void;
  setSendingReply: (sendingReply: boolean) => void;
  setComposerFocused: (composerFocused: boolean) => void;
  setShowViewers: (showViewers: boolean) => void;
  addFloatingEmoji: (emoji: FloatingEmoji) => void;
  removeFloatingEmoji: (id: number) => void;
  toggleShowTags: () => void;
  setMuted: (muted: boolean) => void;
  setSize: (size: { w: number; h: number }) => void;
  /** A new segment, group, session or viewer: drop the composer and panels. */
  resetSegmentUi: () => void;
}

export const createStoryViewerOverlayStore = (selection: StorySelection) =>
  createStore<StoryViewerOverlayState>()((set) => ({
    mounted: false,
    selection,
    deleteConfirmation: null,
    replyText: "",
    sendingReply: false,
    composerFocused: false,
    showViewers: false,
    floatingEmojis: [],
    showTags: false,
    muted: true,
    size: { w: 0, h: 0 },
    setMounted: (mounted) => set({ mounted }),
    setSelection: (next) => set({ selection: next }),
    setDeleteConfirmation: (deleteConfirmation) => set({ deleteConfirmation }),
    setReplyText: (replyText) => set({ replyText }),
    setSendingReply: (sendingReply) => set({ sendingReply }),
    setComposerFocused: (composerFocused) => set({ composerFocused }),
    setShowViewers: (showViewers) => set({ showViewers }),
    addFloatingEmoji: (emoji) => set((s) => ({ floatingEmojis: [...s.floatingEmojis, emoji] })),
    removeFloatingEmoji: (id) =>
      set((s) => ({ floatingEmojis: s.floatingEmojis.filter((f) => f.id !== id) })),
    toggleShowTags: () => set((s) => ({ showTags: !s.showTags })),
    setMuted: (muted) => set({ muted }),
    setSize: (size) => set({ size }),
    resetSegmentUi: () =>
      set({
        replyText: "",
        sendingReply: false,
        composerFocused: false,
        showViewers: false,
        showTags: false,
        floatingEmojis: [],
      }),
  }));
