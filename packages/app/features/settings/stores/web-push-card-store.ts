import { createStore } from "zustand/vanilla";

export type WebPushCardStatus =
  | NotificationPermission
  | "unsupported"
  | "busy"
  | "error";

export interface WebPushCardState {
  status: WebPushCardStatus;
  setStatus: (v: WebPushCardStatus) => void;
}

/** One store per mounted WebPushCard, seeded with the browser permission read on first render. */
export function createWebPushCardStore(initial: WebPushCardStatus) {
  return createStore<WebPushCardState>((set) => ({
    status: initial,
    setStatus: (v) => set({ status: v }),
  }));
}
