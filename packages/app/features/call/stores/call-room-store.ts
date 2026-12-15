import { createStore, type StoreApi } from "zustand/vanilla";

export interface CallViewport {
  width: number;
  height: number;
}

/** One mounted web call room: the alone countdown, the window size the
 *  group grid is laid out for, its page, and the off-page speaker chip. */
export interface CallRoomState {
  aloneSecondsLeft: number | null;
  viewport: CallViewport;
  participantPage: number;
  speakerChipArmed: boolean;
  setAloneSecondsLeft: (aloneSecondsLeft: number | null) => void;
  setViewport: (viewport: CallViewport) => void;
  setParticipantPage: (participantPage: number) => void;
  /** Moves the page with `move(current)`. */
  moveParticipantPage: (move: (current: number) => number) => void;
  setSpeakerChipArmed: (speakerChipArmed: boolean) => void;
  reset: () => void;
}

/** `viewport` is the window size when the room mounts. */
export function createCallRoomStore(initial: { viewport: CallViewport }): StoreApi<CallRoomState> {
  const initialState = () => ({
    aloneSecondsLeft: null as number | null,
    viewport: initial.viewport,
    participantPage: 0,
    speakerChipArmed: false,
  });
  return createStore<CallRoomState>()((set) => ({
    ...initialState(),
    setAloneSecondsLeft: (aloneSecondsLeft) => set({ aloneSecondsLeft }),
    setViewport: (viewport) => set({ viewport }),
    setParticipantPage: (participantPage) => set({ participantPage }),
    moveParticipantPage: (move) => set((s) => ({ participantPage: move(s.participantPage) })),
    setSpeakerChipArmed: (speakerChipArmed) => set({ speakerChipArmed }),
    reset: () => set(initialState()),
  }));
}
