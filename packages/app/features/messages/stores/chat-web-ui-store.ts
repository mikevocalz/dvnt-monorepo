import { create } from "zustand";

export interface LiveCallRoom {
  uuid: string;
  hasVideo: boolean;
  participantCount: number;
}

interface ChatWebUIState {
  showMembers: boolean;
  showAddMember: boolean;
  liveCallRoom: LiveCallRoom | null;
  setShowMembers: (show: boolean) => void;
  setShowAddMember: (show: boolean) => void;
  setLiveCallRoom: (room: LiveCallRoom | null) => void;
  reset: () => void;
}

const initialChatWebUIState = {
  showMembers: false,
  showAddMember: false,
  liveCallRoom: null,
};

export const useChatWebUIStore = create<ChatWebUIState>((set) => ({
  ...initialChatWebUIState,
  setShowMembers: (showMembers) => set({ showMembers }),
  setShowAddMember: (showAddMember) => set({ showAddMember }),
  setLiveCallRoom: (liveCallRoom) => set({ liveCallRoom }),
  reset: () => set(initialChatWebUIState),
}));
