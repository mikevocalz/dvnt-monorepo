import { createStore, type StoreApi } from "zustand/vanilla";

export type TicketActionState = "idle" | "loading" | "success" | "error";

/**
 * Calendar, share and transfer status plus the transfer search sheet for one
 * `TicketActionsBar`. Ticket screens can stack in the native navigator, so
 * each bar owns its own store.
 */
export interface TicketActionsState {
  calendarState: TicketActionState;
  shareState: TicketActionState;
  transferState: TicketActionState;
  showTransferModal: boolean;
  transferQuery: string;
  setCalendarState: (v: TicketActionState) => void;
  setShareState: (v: TicketActionState) => void;
  setTransferState: (v: TicketActionState) => void;
  setShowTransferModal: (v: boolean) => void;
  setTransferQuery: (v: string) => void;
  /** A different ticket or viewer: close the sheet, clear the search, settle the transfer status. */
  resetTransfer: () => void;
}

export function createTicketActionsStore(): StoreApi<TicketActionsState> {
  return createStore<TicketActionsState>()((set) => ({
    calendarState: "idle",
    shareState: "idle",
    transferState: "idle",
    showTransferModal: false,
    transferQuery: "",
    setCalendarState: (v) => set({ calendarState: v }),
    setShareState: (v) => set({ shareState: v }),
    setTransferState: (v) => set({ transferState: v }),
    setShowTransferModal: (v) => set({ showTransferModal: v }),
    setTransferQuery: (v) => set({ transferQuery: v }),
    resetTransfer: () => set({ showTransferModal: false, transferQuery: "", transferState: "idle" }),
  }));
}
