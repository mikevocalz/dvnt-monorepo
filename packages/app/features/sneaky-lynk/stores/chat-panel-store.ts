import { createStore, type StoreApi } from "zustand/vanilla";

/** The web chat panel's composer and scroll state. The draft text itself
 *  stays in the uncontrolled input; only its length is kept here. */
export interface ChatPanelState {
  sending: boolean;
  sendError: string | null;
  draftLength: number;
  emojiOpen: boolean;
  /** The emoji button that takes Tab focus in the tray (roving tabindex). */
  emojiIndex: number;
  emojiHint: string | null;
  hasNewMessages: boolean;
  setSending: (sending: boolean) => void;
  setSendError: (sendError: string | null) => void;
  setDraftLength: (draftLength: number) => void;
  setEmojiOpen: (emojiOpen: boolean) => void;
  toggleEmojiOpen: () => void;
  setEmojiIndex: (emojiIndex: number) => void;
  setEmojiHint: (emojiHint: string | null) => void;
  setHasNewMessages: (hasNewMessages: boolean) => void;
  reset: () => void;
}

const initialChatPanelState = {
  sending: false,
  sendError: null as string | null,
  draftLength: 0,
  emojiOpen: false,
  emojiIndex: 0,
  emojiHint: null as string | null,
  hasNewMessages: false,
};

export function createChatPanelStore(): StoreApi<ChatPanelState> {
  return createStore<ChatPanelState>()((set) => ({
    ...initialChatPanelState,
    setSending: (sending) => set({ sending }),
    setSendError: (sendError) => set({ sendError }),
    setDraftLength: (draftLength) => set({ draftLength }),
    setEmojiOpen: (emojiOpen) => set({ emojiOpen }),
    toggleEmojiOpen: () => set((s) => ({ emojiOpen: !s.emojiOpen })),
    setEmojiIndex: (emojiIndex) => set({ emojiIndex }),
    setEmojiHint: (emojiHint) => set({ emojiHint }),
    setHasNewMessages: (hasNewMessages) => set({ hasNewMessages }),
    reset: () => set(initialChatPanelState),
  }));
}
