import { createStore } from 'zustand'

/** Busy/error/result state for one mounted admin action button. */
export interface ActionStatusState<Result> {
  busy: boolean
  error: string
  result: Result | null
  setBusy: (busy: boolean) => void
  setError: (error: string) => void
  setResult: (result: Result | null) => void
}

export const createActionStatusStore = <Result,>() =>
  createStore<ActionStatusState<Result>>()((set) => ({
    busy: false,
    error: '',
    result: null,
    setBusy: (busy) => set({ busy }),
    setError: (error) => set({ error }),
    setResult: (result) => set({ result }),
  }))
