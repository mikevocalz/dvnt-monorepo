import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export interface ChatLiveCallRoom {
  uuid: string;
  hasVideo: boolean;
  participantCount: number;
}

/**
 * Hydration, validation, add-member sheet and live call state on the chat
 * screen (`chat/[id]`). The shared parts of the chat UI stay in the lib
 * `chat-screen-store`.
 */
export interface ChatRouteState {
  isInitialHydrationComplete: boolean;
  isConversationValid: boolean;
  showAddMember: boolean;
  liveCallRoom: ChatLiveCallRoom | null;
  setIsInitialHydrationComplete: Setter<boolean>;
  setIsConversationValid: Setter<boolean>;
  setShowAddMember: Setter<boolean>;
  setLiveCallRoom: Setter<ChatLiveCallRoom | null>;
}

export const chatRouteStore = createScopedStore<ChatRouteState>(
  (set) => ({
    isInitialHydrationComplete: false,
    isConversationValid: false,
    showAddMember: false,
    liveCallRoom: null,
    setIsInitialHydrationComplete: fieldSetter(
      set,
      "isInitialHydrationComplete",
    ),
    setIsConversationValid: fieldSetter(set, "isConversationValid"),
    setShowAddMember: fieldSetter(set, "showAddMember"),
    setLiveCallRoom: fieldSetter(set, "liveCallRoom"),
  }),
  "chatRouteStore",
);
