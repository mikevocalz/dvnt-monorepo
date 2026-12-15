import type { VideoParticipant } from "@dvnt/app/features/sneaky-lynk/ui";
import type { SneakyRoom } from "@dvnt/app/features/sneaky-lynk/types";
import type { ClassifiedError } from "@dvnt/app/features/sneaky-lynk/errors";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type PresenceTone = "join" | "leave";

export interface PresenceEvent {
  id: string;
  label: string;
  tone: PresenceTone;
}

export interface ReviewedJoin {
  key: string;
  anonymous: boolean;
  cameraOn: boolean;
  micOn: boolean;
}

/** `Identity` is sneaky-lynk's RoomEntryIdentity, bound by the room screen. */
export interface RoomLookup<Identity> {
  key: string;
  status: "loading" | "ready" | "error";
  room: SneakyRoom | null;
  identity: Identity | null;
  error?: string;
}

/** Media and identity choices on the Sneaky Lynk pre-join screen (`sneaky-lynk/room/[id]`). */
export interface SneakyLynkPreJoinState {
  anonymousChoice: boolean;
  cameraOn: boolean;
  micOn: boolean;
  permissionBusy: boolean;
  permissionError: string | null;
  setAnonymous: Setter<boolean>;
  setCameraOn: Setter<boolean>;
  setMicOn: Setter<boolean>;
  setPermissionBusy: Setter<boolean>;
  setPermissionError: Setter<string | null>;
}

export const sneakyLynkPreJoinStore = createScopedStore<SneakyLynkPreJoinState>(
  (set) => ({
    anonymousChoice: false,
    cameraOn: false,
    micOn: false,
    permissionBusy: false,
    permissionError: null,
    setAnonymous: fieldSetter(set, "anonymousChoice"),
    setCameraOn: fieldSetter(set, "cameraOn"),
    setMicOn: fieldSetter(set, "micOn"),
    setPermissionBusy: fieldSetter(set, "permissionBusy"),
    setPermissionError: fieldSetter(set, "permissionError"),
  }),
  "sneakyLynkPreJoinStore",
);

/** Room lookup and reviewed join on the Sneaky Lynk room entry (`sneaky-lynk/room/[id]`). */
export interface SneakyLynkRoomEntryState<Identity> {
  reviewGeneration: number;
  accountGeneration: number;
  lookupAttempt: number;
  reviewedJoin: ReviewedJoin | null;
  roomLookup: RoomLookup<Identity>;
  setReviewGeneration: Setter<number>;
  setAccountGeneration: Setter<number>;
  setLookupAttempt: Setter<number>;
  setReviewedJoin: Setter<ReviewedJoin | null>;
  setRoomLookup: Setter<RoomLookup<Identity>>;
}

export function createSneakyLynkRoomEntryStore<Identity>() {
  return createScopedStore<SneakyLynkRoomEntryState<Identity>>(
    (set) => ({
      reviewGeneration: 0,
      accountGeneration: 0,
      lookupAttempt: 0,
      reviewedJoin: null,
      roomLookup: { key: "", status: "loading", room: null, identity: null },
      setReviewGeneration: fieldSetter(set, "reviewGeneration"),
      setAccountGeneration: fieldSetter(set, "accountGeneration"),
      setLookupAttempt: fieldSetter(set, "lookupAttempt"),
      setReviewedJoin: fieldSetter(set, "reviewedJoin"),
      setRoomLookup: fieldSetter(set, "roomLookup"),
    }),
    "sneakyLynkRoomEntryStore",
  );
}

/** Local capture toggles in the Sneaky Lynk practice room (`sneaky-lynk/room/[id]`, LocalRoom). */
export interface SneakyLynkLocalRoomState {
  localVideoOn: boolean;
  localMicEnabled: boolean;
  isFrontCamera: boolean;
  showTimesUpPaywall: boolean;
  setLocalVideoOn: Setter<boolean>;
  setLocalMicEnabled: Setter<boolean>;
  setIsFrontCamera: Setter<boolean>;
  setShowTimesUpPaywall: Setter<boolean>;
}

export const sneakyLynkLocalRoomStore = createScopedStore<SneakyLynkLocalRoomState>(
  (set) => ({
    localVideoOn: true,
    localMicEnabled: false,
    isFrontCamera: true,
    showTimesUpPaywall: false,
    setLocalVideoOn: fieldSetter(set, "localVideoOn"),
    setLocalMicEnabled: fieldSetter(set, "localMicEnabled"),
    setIsFrontCamera: fieldSetter(set, "isFrontCamera"),
    setShowTimesUpPaywall: fieldSetter(set, "showTimesUpPaywall"),
  }),
  "sneakyLynkLocalRoomStore",
);

/** Join, leave and moderation UI in the live Sneaky Lynk room (`sneaky-lynk/room/[id]`, ServerRoom). */
export interface SneakyLynkServerRoomState {
  joinError: ClassifiedError | null;
  isAppActive: boolean;
  waitingForHost: boolean;
  roomSnapshot: SneakyRoom | null;
  closedReason: string | null;
  presenceEvent: PresenceEvent | null;
  isLeaving: boolean;
  isJoinRetrying: boolean;
  showTimesUpPaywall: boolean;
  actionTarget: VideoParticipant | null;
  allMuted: boolean;
  showParticipantsSheet: boolean;
  setJoinError: Setter<ClassifiedError | null>;
  setIsAppActive: Setter<boolean>;
  setWaitingForHost: Setter<boolean>;
  setRoomSnapshot: Setter<SneakyRoom | null>;
  setClosedReason: Setter<string | null>;
  setPresenceEvent: Setter<PresenceEvent | null>;
  setIsLeaving: Setter<boolean>;
  setIsJoinRetrying: Setter<boolean>;
  setShowTimesUpPaywall: Setter<boolean>;
  setActionTarget: Setter<VideoParticipant | null>;
  setAllMuted: Setter<boolean>;
  setShowParticipantsSheet: Setter<boolean>;
}

export const sneakyLynkServerRoomStore = createScopedStore<SneakyLynkServerRoomState>(
  (set) => ({
    joinError: null,
    isAppActive: false,
    waitingForHost: false,
    roomSnapshot: null,
    closedReason: null,
    presenceEvent: null,
    isLeaving: false,
    isJoinRetrying: false,
    showTimesUpPaywall: false,
    actionTarget: null,
    allMuted: false,
    showParticipantsSheet: false,
    setJoinError: fieldSetter(set, "joinError"),
    setIsAppActive: fieldSetter(set, "isAppActive"),
    setWaitingForHost: fieldSetter(set, "waitingForHost"),
    setRoomSnapshot: fieldSetter(set, "roomSnapshot"),
    setClosedReason: fieldSetter(set, "closedReason"),
    setPresenceEvent: fieldSetter(set, "presenceEvent"),
    setIsLeaving: fieldSetter(set, "isLeaving"),
    setIsJoinRetrying: fieldSetter(set, "isJoinRetrying"),
    setShowTimesUpPaywall: fieldSetter(set, "showTimesUpPaywall"),
    setActionTarget: fieldSetter(set, "actionTarget"),
    setAllMuted: fieldSetter(set, "allMuted"),
    setShowParticipantsSheet: fieldSetter(set, "showParticipantsSheet"),
  }),
  "sneakyLynkServerRoomStore",
);

/** Measured stage height in the Sneaky Lynk room layout (`sneaky-lynk/room/[id]`, RoomLayout). */
export interface SneakyLynkRoomLayoutState {
  stageContentHeight: number;
  setStageContentHeight: Setter<number>;
}

export const sneakyLynkRoomLayoutStore = createScopedStore<SneakyLynkRoomLayoutState>(
  (set) => ({
    stageContentHeight: 0,
    setStageContentHeight: fieldSetter(set, "stageContentHeight"),
  }),
  "sneakyLynkRoomLayoutStore",
);
