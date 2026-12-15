import type { RoomFormat } from "@dvnt/app/features/sneaky-lynk/discovery-filter";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Inbox screen state (`messages`): pager tab and the row being deleted. */
export interface MessagesState {
  activeTab: number;
  deletingConversationId: string | null;
  setActiveTab: Setter<number>;
  setDeletingConversationId: Setter<string | null>;
}

export const messagesStore = createScopedStore<MessagesState>(
  (set) => ({
    activeTab: 0,
    deletingConversationId: null,
    setActiveTab: fieldSetter(set, "activeTab"),
    setDeletingConversationId: fieldSetter(set, "deletingConversationId"),
  }),
  "messagesStore",
);

/** Lynk discovery filters on the `messages` screen's Sneaky Lynk tab. */
export interface MessagesLynkState {
  search: string;
  format: RoomFormat;
  setSearch: Setter<string>;
  setFormat: Setter<RoomFormat>;
}

export const messagesLynkStore = createScopedStore<MessagesLynkState>(
  (set) => ({
    search: "",
    format: "All rooms",
    setSearch: fieldSetter(set, "search"),
    setFormat: fieldSetter(set, "format"),
  }),
  "messagesLynkStore",
);
