import { createStore } from "zustand";

/** Who is typing in one conversation, and whether this member is. */
export interface TypingIndicatorState {
  typingUsers: string[];
  isTyping: boolean;
  setIsTyping: (isTyping: boolean) => void;
  addTypingUser: (userId: string) => void;
  removeTypingUser: (userId: string) => void;
}

export const createTypingIndicatorStore = () =>
  createStore<TypingIndicatorState>()((set) => ({
    typingUsers: [],
    isTyping: false,
    setIsTyping: (isTyping) => set({ isTyping }),
    addTypingUser: (userId) =>
      set((s) => (s.typingUsers.includes(userId) ? s : { typingUsers: [...s.typingUsers, userId] })),
    removeTypingUser: (userId) =>
      set((s) => ({ typingUsers: s.typingUsers.filter((id) => id !== userId) })),
  }));
