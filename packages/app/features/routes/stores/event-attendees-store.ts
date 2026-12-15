import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type AttendeesStatusFilter =
  "all" | "active" | "scanned" | "refunded" | "transfer_pending" | "void";

/** Filters, modal flags and bulk selection on the event attendees screen (`events/[id]/attendees`). */
export interface EventAttendeesState {
  statusFilter: AttendeesStatusFilter;
  searchInput: string;
  exporting: boolean;
  broadcastOpen: boolean;
  compOpen: boolean;
  refundOpen: boolean;
  selecting: boolean;
  selected: Set<string>;
  setStatusFilter: Setter<AttendeesStatusFilter>;
  setSearchInput: Setter<string>;
  setExporting: Setter<boolean>;
  setBroadcastOpen: Setter<boolean>;
  setCompOpen: Setter<boolean>;
  setRefundOpen: Setter<boolean>;
  setSelecting: Setter<boolean>;
  setSelected: Setter<Set<string>>;
}

export const eventAttendeesStore = createScopedStore<EventAttendeesState>(
  (set) => ({
    statusFilter: "all",
    searchInput: "",
    exporting: false,
    broadcastOpen: false,
    compOpen: false,
    refundOpen: false,
    selecting: false,
    selected: new Set<string>(),
    setStatusFilter: fieldSetter(set, "statusFilter"),
    setSearchInput: fieldSetter(set, "searchInput"),
    setExporting: fieldSetter(set, "exporting"),
    setBroadcastOpen: fieldSetter(set, "broadcastOpen"),
    setCompOpen: fieldSetter(set, "compOpen"),
    setRefundOpen: fieldSetter(set, "refundOpen"),
    setSelecting: fieldSetter(set, "selecting"),
    setSelected: fieldSetter(set, "selected"),
  }),
  "eventAttendeesStore",
);
