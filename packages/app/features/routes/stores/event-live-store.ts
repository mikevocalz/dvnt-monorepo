import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export const LIVE_BUCKET_COUNT = 30;

export interface LiveScanRow {
  id: string;
  checked_in_at: string;
  ticket_type_name?: string;
  qr_token?: string;
}

/** Counters, scan feed and per-minute buckets on the event war room screen (`events/[id]/live`). */
export interface EventLiveState {
  eventTitle: string | null;
  sold: number;
  scannedCount: number;
  refunded: number;
  recent: LiveScanRow[];
  connected: boolean;
  loading: boolean;
  buckets: number[];
  setEventTitle: Setter<string | null>;
  setSold: Setter<number>;
  setScannedCount: Setter<number>;
  setRefunded: Setter<number>;
  setRecent: Setter<LiveScanRow[]>;
  setConnected: Setter<boolean>;
  setLoading: Setter<boolean>;
  setBuckets: Setter<number[]>;
}

export const eventLiveStore = createScopedStore<EventLiveState>(
  (set) => ({
    eventTitle: null,
    sold: 0,
    scannedCount: 0,
    refunded: 0,
    recent: [],
    connected: false,
    loading: true,
    buckets: Array<number>(LIVE_BUCKET_COUNT).fill(0),
    setEventTitle: fieldSetter(set, "eventTitle"),
    setSold: fieldSetter(set, "sold"),
    setScannedCount: fieldSetter(set, "scannedCount"),
    setRefunded: fieldSetter(set, "refunded"),
    setRecent: fieldSetter(set, "recent"),
    setConnected: fieldSetter(set, "connected"),
    setLoading: fieldSetter(set, "loading"),
    setBuckets: fieldSetter(set, "buckets"),
  }),
  "eventLiveStore",
);
