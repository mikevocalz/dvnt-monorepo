import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Conversation-creation guard on the new message screen (`messages/new`). */
export interface NewMessageState {
  isCreatingConversation: boolean;
  setIsCreatingConversation: Setter<boolean>;
}

export const newMessageStore = createScopedStore<NewMessageState>(
  (set) => ({
    isCreatingConversation: false,
    setIsCreatingConversation: fieldSetter(set, "isCreatingConversation"),
  }),
  "newMessageStore",
);
