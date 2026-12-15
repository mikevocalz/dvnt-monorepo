"use client";

/** Game Night room state. Zustand, per the repo's state rule — never useState. */

import { create } from "zustand";
import type { GameNightMessage } from "./rooms-api";
import { toggleCardSelection } from "./components/instance-stores";

export interface RoomPlayer {
  id: string;
  name: string | null;
  avatar: string | null;
  joinedAt: number;
}

/** "empty" is not a status: an empty roster is a CONNECTED room with one person. */
export type RoomStatus = "idle" | "connecting" | "connected" | "error";

/** Lobby screen request state. Discarded when the lobby unmounts. */
interface LobbyFields {
  /** Web: "Start a room" in flight / its error. */
  startPending: boolean;
  startError: string | null;
  /** Web: "Join room" in flight / its error. */
  joinPending: boolean;
  joinError: string | null;
  /** Native: one busy flag and one error shared by start and join. */
  lobbyBusy: boolean;
  lobbyError: string | null;
}

/** Room screen local state. Discarded when the room unmounts. */
interface RoomFields {
  rulesOpen: boolean;
  /** Selected card ids in tap order, reset every round. */
  selected: string[];
  /** Native: last command failure. */
  commandError: string | null;
  /** Native: chat messages, newest first as fetchRoomMessages returns them. */
  messages: GameNightMessage[];
  /** Native: chat draft. */
  draft: string;
}

interface GameNightState extends LobbyFields, RoomFields {
  players: RoomPlayer[];
  status: RoomStatus;
  joinCode: string;
  copied: boolean;
  setPlayers: (players: RoomPlayer[]) => void;
  setStatus: (status: RoomStatus) => void;
  setJoinCode: (joinCode: string) => void;
  setCopied: (copied: boolean) => void;

  setStartPending: (startPending: boolean) => void;
  setStartError: (startError: string | null) => void;
  setJoinPending: (joinPending: boolean) => void;
  setJoinError: (joinError: string | null) => void;
  setLobbyBusy: (lobbyBusy: boolean) => void;
  setLobbyError: (lobbyError: string | null) => void;
  resetLobby: () => void;

  setRulesOpen: (next: boolean | ((open: boolean) => boolean)) => void;
  toggleSelected: (cardId: string, pick: number) => void;
  clearSelected: () => void;
  setCommandError: (commandError: string | null) => void;
  setMessages: (messages: GameNightMessage[]) => void;
  setDraft: (draft: string) => void;
  resetRoom: () => void;
}

const LOBBY_INITIAL: LobbyFields = {
  startPending: false,
  startError: null,
  joinPending: false,
  joinError: null,
  lobbyBusy: false,
  lobbyError: null,
};

const ROOM_INITIAL: RoomFields = {
  rulesOpen: false,
  selected: [],
  commandError: null,
  messages: [],
  draft: "",
};

export const useGameNightStore = create<GameNightState>((set) => ({
  players: [],
  status: "idle",
  joinCode: "",
  copied: false,
  ...LOBBY_INITIAL,
  ...ROOM_INITIAL,
  setPlayers: (players) => set({ players }),
  setStatus: (status) => set({ status }),
  setJoinCode: (joinCode) => set({ joinCode }),
  setCopied: (copied) => set({ copied }),

  setStartPending: (startPending) => set({ startPending }),
  setStartError: (startError) => set({ startError }),
  setJoinPending: (joinPending) => set({ joinPending }),
  setJoinError: (joinError) => set({ joinError }),
  setLobbyBusy: (lobbyBusy) => set({ lobbyBusy }),
  setLobbyError: (lobbyError) => set({ lobbyError }),
  resetLobby: () => set(LOBBY_INITIAL),

  setRulesOpen: (next) =>
    set((s) => ({
      rulesOpen: typeof next === "function" ? next(s.rulesOpen) : next,
    })),
  toggleSelected: (cardId, pick) =>
    set((s) => ({ selected: toggleCardSelection(s.selected, cardId, pick) })),
  clearSelected: () => set({ selected: [] }),
  setCommandError: (commandError) => set({ commandError }),
  setMessages: (messages) => set({ messages }),
  setDraft: (draft) => set({ draft }),
  resetRoom: () => set(ROOM_INITIAL),
}));
