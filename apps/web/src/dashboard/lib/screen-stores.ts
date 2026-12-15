import { createStore } from 'zustand'

/**
 * Per-mount UI state for the admin console screens. Each screen creates its
 * own store when it mounts, so leaving a tab discards its filters and drafts
 * exactly as the component state it replaces did.
 */

export interface ListScreenState {
  search: string
  status: string
  page: number
  setSearch: (search: string) => void
  setStatus: (status: string) => void
  setPage: (page: number) => void
}

/** Search box, status filter and page for a paged admin table. A new filter returns to page 1. */
export const createListScreenStore = (status = '') =>
  createStore<ListScreenState>()((set) => ({
    search: '',
    status,
    page: 1,
    setSearch: (search) => set({ search, page: 1 }),
    setStatus: (next) => set({ status: next, page: 1 }),
    setPage: (page) => set({ page }),
  }))

export interface EventEditDraft {
  title: string
  startsAt: string
  endsAt: string
  capacity: string
  location: string
}

export interface EventEditFormState extends EventEditDraft {
  setField: <K extends keyof EventEditDraft>(field: K, value: EventEditDraft[K]) => void
  load: (draft: EventEditDraft) => void
}

export const createEventEditFormStore = () =>
  createStore<EventEditFormState>()((set) => ({
    title: '',
    startsAt: '',
    endsAt: '',
    capacity: '',
    location: '',
    setField: (field, value) => set({ [field]: value } as Partial<EventEditDraft>),
    load: (draft) => set(draft),
  }))

export type Period = '24h' | '7d' | '30d'

export interface MetricsScreenState<Data> {
  period: Period
  data: Data
  loading: boolean
  error: string | null
  setPeriod: (period: Period) => void
  start: () => void
  succeed: (data: Data) => void
  fail: (error: string) => void
}

/** Period selector plus one load's result for a health/metrics screen. */
export const createMetricsScreenStore = <Data,>(empty: Data) =>
  createStore<MetricsScreenState<Data>>()((set) => ({
    period: '7d',
    data: empty,
    loading: true,
    error: null,
    setPeriod: (period) => set({ period }),
    start: () => set({ loading: true, error: null }),
    succeed: (data) => set({ data, loading: false }),
    fail: (error) => set({ error, loading: false }),
  }))
