import { createStore } from 'zustand'

export type AuthorAccount = { id: string | number; name: string; avatarUrl: string | null }
type Update<T> = T | ((previous: T) => T)
const apply = <T,>(next: Update<T>, previous: T): T =>
  typeof next === 'function' ? (next as (previous: T) => T)(previous) : next

/** Search, paging and add-author state for one mounted AccountAuthorPicker. */
export interface AccountAuthorPickerState {
  query: string
  page: number
  accounts: AuthorAccount[]
  selected: AuthorAccount | null
  nextPage: number | null
  loading: boolean
  busy: boolean
  error: string
  result: { name: string; editURL: string } | null
  retry: number
  setQuery: (query: string) => void
  setPage: (page: number) => void
  setAccounts: (accounts: Update<AuthorAccount[]>) => void
  setSelected: (selected: Update<AuthorAccount | null>) => void
  setNextPage: (nextPage: number | null) => void
  setLoading: (loading: boolean) => void
  setBusy: (busy: boolean) => void
  setError: (error: string) => void
  setResult: (result: { name: string; editURL: string } | null) => void
  bumpRetry: () => void
  /** A different document: drop everything tied to the previous one. */
  resetForDocument: () => void
}

export const createAccountAuthorPickerStore = () =>
  createStore<AccountAuthorPickerState>()((set) => ({
    query: '',
    page: 1,
    accounts: [],
    selected: null,
    nextPage: null,
    loading: false,
    busy: false,
    error: '',
    result: null,
    retry: 0,
    setQuery: (query) => set({ query }),
    setPage: (page) => set({ page }),
    setAccounts: (accounts) => set((s) => ({ accounts: apply(accounts, s.accounts) })),
    setSelected: (selected) => set((s) => ({ selected: apply(selected, s.selected) })),
    setNextPage: (nextPage) => set({ nextPage }),
    setLoading: (loading) => set({ loading }),
    setBusy: (busy) => set({ busy }),
    setError: (error) => set({ error }),
    setResult: (result) => set({ result }),
    bumpRetry: () => set((s) => ({ retry: s.retry + 1 })),
    resetForDocument: () =>
      set({ busy: false, query: '', page: 1, accounts: [], selected: null, result: null, error: '' }),
  }))
