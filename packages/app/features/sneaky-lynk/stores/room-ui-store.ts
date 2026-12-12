/**
 * Tiny web-only UI Zustand store for the WEB Sneaky Lynk room screen.
 *
 * Room-domain state (hand-raise, eject, chat flags) lives in the SHARED
 * `useRoomStore`; this store holds ONLY the web-specific connection phase /
 * pre-join bits that have no native equivalent (the native screen used
 * `useState` for these, but the web HARD CONVENTION is Zustand — no useState).
 */

import { create } from "zustand";
import { AudioOutputRouter, initialAudioOutputState, type AudioOutputState } from "../../../lib/lynk/audio-output-router";
import type { EjectKind } from "../ui/EjectModal.types";
import type { SneakyRoom } from "@dvnt/app/features/sneaky-lynk/types";

export type RoomPhase =
  | "prejoin"
  | "looking-up"
  | "joining"
  | "connecting"
  | "connected"
  | "closed"
  /** Web client refused a peer token because the room is app-only. Terminal
   *  on this rail — the only escape is opening the room in the DVNT app. */
  | "app-only"
  /** Event Lynk the host has not started. Joins on its own once they do. */
  | "waiting"
  | "error";

export type ModerationConfirm =
  | { action: "remove"; userId: string; name: string }
  | { action: "muteAll" }
  | { action: "speaker" | "listener"; userId: string; name: string };

/** "sending" keeps the report dialog open and locked until the server answers,
 *  so one report cannot be submitted twice. */
export type ReportRoomStep = "idle" | "confirm" | "sending";

interface RoomUIStore {
  /** Guards the join effect so it runs exactly once per mount. */
  initStarted: boolean;
  phase: RoomPhase;
  joinAnonymous: boolean;
  /** Pre-join media choices. You decide how you arrive BEFORE the room sees
   *  you — walking in already live is the thing people are afraid of. */
  joinCameraOn: boolean;
  joinMicOn: boolean;
  /** Session-only hardware choices, reset on room/account exit. Empty = system default. */
  cameraDeviceId: string;
  microphoneDeviceId: string;
  audioOutput: AudioOutputRouter;
  audioOutputState: AudioOutputState;
  isDeviceSettingsOpen: boolean;
  /** A removal or mute-everyone the host has asked for and not yet confirmed. */
  moderationConfirm: ModerationConfirm | null;
  /** Where this participant is in reporting the Lynk. Any role can report. */
  reportRoomStep: ReportRoomStep;
  roomSnapshot: SneakyRoom | null;
  closedReason: string | null;
  errorMessage: string | null;
  isMicOn: boolean;
  isCameraOn: boolean;
  /**
   * The role `video_join_room` resolved for this member. State, not a ref:
   * only publisher roles capture, so `canPublish` has to re-render the room
   * when the role lands. A ref would
   * leave a host stuck as a silent listener.
   */
  localRole: string | null;
  /**
   * OUR user id as the SERVER knows it (`video_join_room`'s user payload).
   * This is the id written to `video_room_members.user_id` and the one
   * `peerIdForMember` derives from. The auth store's id is not the same
   * value, so every roster comparison has to use this one.
   */
  localUserId: string | null;

  /**
   * WEB-only surfaces with no native-useState equivalent. The native room
   * uses bottom-sheets (RoomParticipantsSheet) + an RN subscription paywall;
   * on web (Law 3) these become side-panels / dialogs, driven from here.
   * Chat + hand-queue open flags stay in the SHARED `useRoomStore` (parity).
   */
  isParticipantsOpen: boolean;
  /** Free host → countdown timer + duration-limit paywall. Set after the
   *  `sneaky_subscriptions` lookup; null until known. */
  isPaidHost: boolean | null;
  /** Wall-clock ms the room timer counts down from (host's connect time). */
  timerStartedAt: number | null;
  /** Free-host duration-limit dialog (mirrors the native time-up paywall). */
  showTimeUp: boolean;
  /** Pinned banner shown when the host kicks/bans the local user or ends the
   *  room (mirrors the native EjectModal). */
  /** Why this session ended without the user choosing it. Structured: a kick,
   *  a ban and a room simply ending are three different facts, and flattening
   *  them into one sentence is what let the web modal claim a ban was just a
   *  removal. */
  eject: { kind: EjectKind; reason?: string } | null;
  /** Seconds left before a finished room exits itself. Null when not counting. */
  ejectCountdown: number | null;
  /** The host is holding this participant muted. While true they cannot turn
   *  their own microphone on — see lib/video/host-mute. */
  hostMuteLocked: boolean;
  /** Stage tile whose overlay controls a touch viewer has opened. Hover and
   *  keyboard focus reveal them in CSS; touch has neither, so it needs state. */
  tileControlsKey: string | null;
  /** Server session deadline (video_rooms.ends_at) from the join response.
   *  `undefined` = backend predates the gate, `null` = unlimited, ISO = limited.
   *  The timer DISPLAYS this; it never decides it. */
  serverEndsAt: string | null | undefined;

  setInitStarted: (v: boolean) => void;
  setPhase: (v: RoomPhase) => void;
  setJoinAnonymous: (v: boolean) => void;
  setJoinCameraOn: (v: boolean) => void;
  setJoinMicOn: (v: boolean) => void;
  setCameraDeviceId: (v: string) => void;
  setMicrophoneDeviceId: (v: string) => void;
  setDeviceSettingsOpen: (v: boolean) => void;
  setModerationConfirm: (request: ModerationConfirm | null) => void;
  setReportRoomStep: (step: ReportRoomStep) => void;
  setRoomSnapshot: (v: SneakyRoom | null) => void;
  setClosed: (reason: string) => void;
  setAppOnly: () => void;
  setError: (message: string) => void;
  setMicOn: (v: boolean) => void;
  setCameraOn: (v: boolean) => void;
  setLocalRole: (v: string | null) => void;
  setLocalUserId: (v: string | null) => void;
  setParticipantsOpen: (v: boolean) => void;
  setIsPaidHost: (v: boolean) => void;
  setTimerStartedAt: (v: number) => void;
  setShowTimeUp: (v: boolean) => void;
  setEject: (v: { kind: EjectKind; reason?: string } | null) => void;
  setEjectCountdown: (v: number | null) => void;
  setHostMuteLocked: (v: boolean) => void;
  setTileControlsKey: (v: string | null) => void;
  setServerEndsAt: (v: string | null) => void;
  reset: () => void;
}

const initialUIState = {
  initStarted: false,
  phase: "prejoin" as RoomPhase,
  joinAnonymous: false,
  // Both start off, as on native: nothing captures until the person turns it on.
  joinCameraOn: false,
  joinMicOn: false,
  cameraDeviceId: "",
  microphoneDeviceId: "",
  isDeviceSettingsOpen: false,
  moderationConfirm: null as ModerationConfirm | null,
  reportRoomStep: "idle" as ReportRoomStep,
  roomSnapshot: null as SneakyRoom | null,
  closedReason: null as string | null,
  errorMessage: null as string | null,
  isMicOn: false,
  isCameraOn: false,
  localRole: null as string | null,
  localUserId: null as string | null,
  isParticipantsOpen: false,
  isPaidHost: null as boolean | null,
  timerStartedAt: null as number | null,
  showTimeUp: false,
  eject: null as { kind: EjectKind; reason?: string } | null,
  ejectCountdown: null as number | null,
  hostMuteLocked: false,
  tileControlsKey: null as string | null,
  serverEndsAt: undefined as string | null | undefined,
};

export const useRoomUIStore = create<RoomUIStore>((set, get) => ({
  ...initialUIState,
  audioOutputState: initialAudioOutputState,
  audioOutput: new AudioOutputRouter(audioOutputState => set({ audioOutputState })),

  setInitStarted: (initStarted) => set({ initStarted }),
  setPhase: (phase) => set({ phase }),
  setJoinAnonymous: (joinAnonymous) => set({ joinAnonymous }),
  setJoinCameraOn: (joinCameraOn) => set({ joinCameraOn }),
  setJoinMicOn: (joinMicOn) => set({ joinMicOn }),
  setCameraDeviceId: (cameraDeviceId) => set({ cameraDeviceId }),
  setMicrophoneDeviceId: (microphoneDeviceId) => set({ microphoneDeviceId }),
  setDeviceSettingsOpen: (isDeviceSettingsOpen) => set({ isDeviceSettingsOpen }),
  setModerationConfirm: (moderationConfirm) => set({ moderationConfirm }),
  setReportRoomStep: (reportRoomStep) => set({ reportRoomStep }),
  setRoomSnapshot: (roomSnapshot) => set({ roomSnapshot }),
  setClosed: (closedReason) => set({ phase: "closed", closedReason }),
  setAppOnly: () => set({ phase: "app-only" }),
  setError: (errorMessage) => set({ phase: "error", errorMessage }),
  setMicOn: (isMicOn) => set({ isMicOn }),
  setCameraOn: (isCameraOn) => set({ isCameraOn }),
  setLocalRole: (localRole) => set({ localRole }),
  setLocalUserId: (localUserId) => set({ localUserId }),
  setParticipantsOpen: (isParticipantsOpen) => set({ isParticipantsOpen }),
  setIsPaidHost: (isPaidHost) => set({ isPaidHost }),
  setTimerStartedAt: (timerStartedAt) => set({ timerStartedAt }),
  setShowTimeUp: (showTimeUp) => set({ showTimeUp }),
  setEject: (eject) => set({ eject }),
  setEjectCountdown: (ejectCountdown) => set({ ejectCountdown }),
  setHostMuteLocked: (hostMuteLocked) => set({ hostMuteLocked }),
  setTileControlsKey: (tileControlsKey) => set({ tileControlsKey }),
  setServerEndsAt: (serverEndsAt) => set({ serverEndsAt }),
  reset: () => {
    get().audioOutput.dispose();
    set({ ...initialUIState, audioOutputState: initialAudioOutputState,
      audioOutput: new AudioOutputRouter(audioOutputState => set({ audioOutputState })) });
  },
}));
