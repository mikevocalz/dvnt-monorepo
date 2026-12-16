import { createStore, type StoreApi } from "zustand/vanilla";
import type { ConferenceGrant, ConferenceMedia } from "@dvnt/app/lib/lynk/FishjamConference.web";
import type { SneakyUser } from "../types";
import type { ClassifiedError } from "../errors";

/** Who the server admitted, for which signed-in account, with which conference grant. */
export interface WebRoomAdmission {
  owner: string;
  user: SneakyUser;
  conference?: ConferenceGrant;
}

export interface WebRoomEvent {
  id: string;
  title: string;
  slug: string | null;
}

/**
 * One mounted web room (`RoomInner`). The room is keyed by room and account,
 * so every entry gets a fresh store: an admission, a join attempt or a pending
 * moderation lock never outlives the room/account it belongs to.
 */
export interface WebRoomState {
  admission: WebRoomAdmission | null;
  /** The latest media snapshot and the conference peer it came from. */
  conferenceSnapshot: { peerId: string; media: ConferenceMedia } | null;
  relaySlow: boolean;
  recoveryAttempt: number;
  videoPanelKey: string | null;
  directChatTarget: number | "inbox" | null;
  /** Bumped to run the join effect again (waiting room, full-room retry). */
  joinAttempt: number;
  joinFailure: ClassifiedError | null;
  pageActive: boolean;
  showEndConfirm: boolean;
  lynkEvent: WebRoomEvent | null;
  isLeaving: boolean;
  moderationPending: ReadonlySet<string>;
  receiveQualities: string;

  setAdmission: (admission: WebRoomAdmission | null) => void;
  updateAdmission: (update: (previous: WebRoomAdmission | null) => WebRoomAdmission | null) => void;
  setConferenceSnapshot: (snapshot: { peerId: string; media: ConferenceMedia } | null) => void;
  setRelaySlow: (relaySlow: boolean) => void;
  bumpRecoveryAttempt: () => void;
  setVideoPanelKey: (videoPanelKey: string | null) => void;
  setDirectChatTarget: (target: number | "inbox" | null) => void;
  bumpJoinAttempt: () => void;
  setJoinFailure: (joinFailure: ClassifiedError | null) => void;
  setPageActive: (pageActive: boolean) => void;
  setShowEndConfirm: (showEndConfirm: boolean) => void;
  setLynkEvent: (lynkEvent: WebRoomEvent | null) => void;
  setIsLeaving: (isLeaving: boolean) => void;
  setModerationPending: (moderationPending: ReadonlySet<string>) => void;
  setReceiveQualities: (receiveQualities: string) => void;
  reset: () => void;
}

/** `pageActive` is the document's visibility when the room mounts. */
export function createWebRoomStore(initial: { pageActive: boolean }): StoreApi<WebRoomState> {
  const initialState = () => ({
    admission: null as WebRoomAdmission | null,
    conferenceSnapshot: null as { peerId: string; media: ConferenceMedia } | null,
    relaySlow: false,
    recoveryAttempt: 0,
    videoPanelKey: null as string | null,
    directChatTarget: null as number | "inbox" | null,
    joinAttempt: 0,
    joinFailure: null as ClassifiedError | null,
    pageActive: initial.pageActive,
    showEndConfirm: false,
    lynkEvent: null as WebRoomEvent | null,
    isLeaving: false,
    moderationPending: new Set<string>() as ReadonlySet<string>,
    receiveQualities: "",
  });
  return createStore<WebRoomState>()((set) => ({
    ...initialState(),
    setAdmission: (admission) => set({ admission }),
    updateAdmission: (update) => set((s) => ({ admission: update(s.admission) })),
    setConferenceSnapshot: (conferenceSnapshot) => set({ conferenceSnapshot }),
    setRelaySlow: (relaySlow) => set({ relaySlow }),
    bumpRecoveryAttempt: () => set((s) => ({ recoveryAttempt: s.recoveryAttempt + 1 })),
    setVideoPanelKey: (videoPanelKey) => set({ videoPanelKey }),
    setDirectChatTarget: (directChatTarget) => set({ directChatTarget }),
    bumpJoinAttempt: () => set((s) => ({ joinAttempt: s.joinAttempt + 1 })),
    setJoinFailure: (joinFailure) => set({ joinFailure }),
    setPageActive: (pageActive) => set({ pageActive }),
    setShowEndConfirm: (showEndConfirm) => set({ showEndConfirm }),
    setLynkEvent: (lynkEvent) => set({ lynkEvent }),
    setIsLeaving: (isLeaving) => set({ isLeaving }),
    setModerationPending: (moderationPending) => set({ moderationPending }),
    setReceiveQualities: (receiveQualities) => set({ receiveQualities }),
    reset: () => set(initialState()),
  }));
}
