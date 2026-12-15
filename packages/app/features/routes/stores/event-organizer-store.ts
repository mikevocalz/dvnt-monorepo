import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export interface Ticket {
  category?: string | null;
  id: string;
  user?: {
    username?: string;
    name?: string;
    avatar?: string;
  };
  status: "active" | "scanned" | "refunded" | "void" | "transfer_pending" | "valid" | "checked_in" | "revoked";
  checked_in_at?: string | null;
  checkedInAt?: string;
  createdAt: string;
}

/** Ticket roster, offline and refund state on `events/[id]/organizer`. */
export interface EventOrganizerState {
  eventTickets: Ticket[];
  isLoading: boolean;
  loadError: boolean;
  loadedEventId: string;
  isRefreshing: boolean;
  isDownloading: boolean;
  isSyncing: boolean;
  refundingTicketId: string | null;
  setEventTickets: Setter<Ticket[]>;
  setIsLoading: Setter<boolean>;
  setLoadError: Setter<boolean>;
  setLoadedEventId: Setter<string>;
  setIsRefreshing: Setter<boolean>;
  setIsDownloading: Setter<boolean>;
  setIsSyncing: Setter<boolean>;
  setRefundingTicketId: Setter<string | null>;
}

export const eventOrganizerStore = createScopedStore<EventOrganizerState>(
  (set) => ({
    eventTickets: [],
    isLoading: true,
    loadError: false,
    loadedEventId: "",
    isRefreshing: false,
    isDownloading: false,
    isSyncing: false,
    refundingTicketId: null,
    setEventTickets: fieldSetter(set, "eventTickets"),
    setIsLoading: fieldSetter(set, "isLoading"),
    setLoadError: fieldSetter(set, "loadError"),
    setLoadedEventId: fieldSetter(set, "loadedEventId"),
    setIsRefreshing: fieldSetter(set, "isRefreshing"),
    setIsDownloading: fieldSetter(set, "isDownloading"),
    setIsSyncing: fieldSetter(set, "isSyncing"),
    setRefundingTicketId: fieldSetter(set, "refundingTicketId"),
  }),
  "eventOrganizerStore",
);
