import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomComment } from "../api/comments";

export interface CommentReaction {
  emoji: string;
  userId: string;
  username: string;
}

/** The native chat sheet's composer, local reactions, scroll and typing state. */
export interface ChatSheetState {
  inputText: string;
  cursorPos: number;
  isSubmitting: boolean;
  replyingTo: RoomComment | null;
  commentReactions: Record<number, CommentReaction[]>;
  isPinnedToBottom: boolean;
  newMessagesCount: number;
  /** Who is typing right now, by broadcast sender id. */
  typingUsers: Record<string, string>;
  setInputText: (inputText: string) => void;
  /** Clears the composer only if it still holds `body` (text typed while sending stays). */
  clearSentText: (body: string) => void;
  setCursorPos: (cursorPos: number) => void;
  setIsSubmitting: (isSubmitting: boolean) => void;
  setReplyingTo: (replyingTo: RoomComment | null) => void;
  /** Adds `reaction` to the comment, or removes it if this user already sent that emoji. */
  toggleReaction: (commentId: number, reaction: CommentReaction) => void;
  setIsPinnedToBottom: (isPinnedToBottom: boolean) => void;
  addNewMessages: (count: number) => void;
  setNewMessagesCount: (newMessagesCount: number) => void;
  setTyping: (userId: string, username: string) => void;
  clearTyping: (userId: string) => void;
  clearAllTyping: () => void;
  reset: () => void;
}

const initialChatSheetState = () => ({
  inputText: "",
  cursorPos: 0,
  isSubmitting: false,
  replyingTo: null as RoomComment | null,
  commentReactions: {} as Record<number, CommentReaction[]>,
  isPinnedToBottom: true,
  newMessagesCount: 0,
  typingUsers: {} as Record<string, string>,
});

export function createChatSheetStore(): StoreApi<ChatSheetState> {
  return createStore<ChatSheetState>()((set) => ({
    ...initialChatSheetState(),
    setInputText: (inputText) => set({ inputText }),
    clearSentText: (body) => set((s) => ({ inputText: s.inputText.trim() === body ? "" : s.inputText })),
    setCursorPos: (cursorPos) => set({ cursorPos }),
    setIsSubmitting: (isSubmitting) => set({ isSubmitting }),
    setReplyingTo: (replyingTo) => set({ replyingTo }),
    toggleReaction: (commentId, reaction) => set((s) => {
      const existing = s.commentReactions[commentId] || [];
      const alreadyReacted = existing.find((r) => r.emoji === reaction.emoji && r.userId === reaction.userId);
      const updated = alreadyReacted
        ? existing.filter((r) => !(r.emoji === reaction.emoji && r.userId === reaction.userId))
        : [...existing, reaction];
      return { commentReactions: { ...s.commentReactions, [commentId]: updated } };
    }),
    setIsPinnedToBottom: (isPinnedToBottom) => set({ isPinnedToBottom }),
    addNewMessages: (count) => set((s) => ({ newMessagesCount: s.newMessagesCount + count })),
    setNewMessagesCount: (newMessagesCount) => set({ newMessagesCount }),
    setTyping: (userId, username) => set((s) => ({ typingUsers: { ...s.typingUsers, [userId]: username } })),
    clearTyping: (userId) => set((s) => {
      const next = { ...s.typingUsers };
      delete next[userId];
      return { typingUsers: next };
    }),
    clearAllTyping: () => set({ typingUsers: {} }),
    reset: () => set(initialChatSheetState()),
  }));
}

/** One chat bubble's reaction picker. Every bubble owns its own. */
export interface CommentBubbleState {
  showReactionPicker: boolean;
  toggleReactionPicker: () => void;
  setShowReactionPicker: (showReactionPicker: boolean) => void;
  reset: () => void;
}

export function createCommentBubbleStore(): StoreApi<CommentBubbleState> {
  return createStore<CommentBubbleState>()((set) => ({
    showReactionPicker: false,
    toggleReactionPicker: () => set((s) => ({ showReactionPicker: !s.showReactionPicker })),
    setShowReactionPicker: (showReactionPicker) => set({ showReactionPicker }),
    reset: () => set({ showReactionPicker: false }),
  }));
}

/** One thread's replies toggle. Every thread owns its own. */
export interface ThreadItemState {
  showReplies: boolean;
  setShowReplies: (showReplies: boolean) => void;
  reset: () => void;
}

export function createThreadItemStore(): StoreApi<ThreadItemState> {
  return createStore<ThreadItemState>()((set) => ({
    showReplies: true,
    setShowReplies: (showReplies) => set({ showReplies }),
    reset: () => set({ showReplies: true }),
  }));
}
