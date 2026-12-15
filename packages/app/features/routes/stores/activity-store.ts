import { createScopedStore, fieldSetter, type Setter } from "./scoped-store.ts";

export const ACTIVITY_TABS = [
  "All",
  "Follows",
  "Likes",
  "Comments",
  "Mentions",
  "Tickets",
  "Liked",
] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number];

/** Tab, refresh and follow-pending state on the activity tab (`(tabs)/activity`). */
export interface ActivityState {
  activeTab: ActivityTab;
  refreshing: boolean;
  isMarkingAllRead: boolean;
  pendingFollows: Set<string>;
  setActiveTab: Setter<ActivityTab>;
  setRefreshing: Setter<boolean>;
  setIsMarkingAllRead: Setter<boolean>;
  setPendingFollows: Setter<Set<string>>;
}

export const activityStore = createScopedStore<ActivityState>(
  (set) => ({
    activeTab: "All",
    refreshing: false,
    isMarkingAllRead: false,
    pendingFollows: new Set<string>(),
    setActiveTab: fieldSetter(set, "activeTab"),
    setRefreshing: fieldSetter(set, "refreshing"),
    setIsMarkingAllRead: fieldSetter(set, "isMarkingAllRead"),
    setPendingFollows: fieldSetter(set, "pendingFollows"),
  }),
  "activityStore",
);

/**
 * Legacy co-organizer accept button on an activity row (`(tabs)/activity`).
 * Each row's button creates its own instance.
 */
export interface ActivityInviteAcceptState {
  accepted: boolean;
  loading: boolean;
  setAccepted: Setter<boolean>;
  setLoading: Setter<boolean>;
}

export const activityInviteAcceptStore =
  createScopedStore<ActivityInviteAcceptState>(
    (set) => ({
      accepted: false,
      loading: false,
      setAccepted: fieldSetter(set, "accepted"),
      setLoading: fieldSetter(set, "loading"),
    }),
    "activityInviteAcceptStore",
  );

/**
 * Co-organizer invite accept/decline actions on an activity row
 * (`(tabs)/activity`). Each row's actions create their own instance.
 */
export interface ActivityCoOrgInviteState {
  resolved: null | "accepted" | "declined";
  loading: null | "accept" | "decline";
  setResolved: Setter<null | "accepted" | "declined">;
  setLoading: Setter<null | "accept" | "decline">;
}

export const activityCoOrgInviteStore =
  createScopedStore<ActivityCoOrgInviteState>(
    (set) => ({
      resolved: null,
      loading: null,
      setResolved: fieldSetter(set, "resolved"),
      setLoading: fieldSetter(set, "loading"),
    }),
    "activityCoOrgInviteStore",
  );
