import { createStore } from "zustand/vanilla";
import type { GameNightState } from "./rooms-api";

export type GameNightStatus =
  | "idle"
  | "loading"
  | "ready"
  | "error"
  | "not_found";

export interface GameStateStore {
  state: GameNightState | null;
  status: GameNightStatus;
  error: string | null;
  setState: (state: GameNightState | null) => void;
  setStatus: (
    next: GameNightStatus | ((prev: GameNightStatus) => GameNightStatus),
  ) => void;
  setError: (error: string | null) => void;
}

/** One store per `useGameNightState` call, so two rooms never share a projection. */
export function createGameStateStore() {
  return createStore<GameStateStore>((set) => ({
    state: null,
    status: "idle",
    error: null,
    setState: (state) => set({ state }),
    setStatus: (next) =>
      set((s) => ({
        status: typeof next === "function" ? next(s.status) : next,
      })),
    setError: (error) => set({ error }),
  }));
}
