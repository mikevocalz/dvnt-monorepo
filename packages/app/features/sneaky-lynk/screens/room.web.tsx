"use client";

/**
 * Sneaky Lynk Room — WEB (port of native
 * `app/(protected)/sneaky-lynk/room/[id].tsx`).
 *
 * Media runs on the Fishjam conference (docs/adr/005), the same room the
 * iOS and Android app joins.
 * Join/leave, roles, ejection, mute, chat, reactions, hand queue and billing
 * remain owned by the Supabase room domain. The roster, not provider client
 * metadata, binds media to the active participant's display identity.
 *
 * Law 1 (data is sacred): the PORTABLE sneaky-lynk hooks/mutations are wired
 * verbatim —
 *   - Pre-join lookup: `sneakyLynkApi.getRoomById(id)`.
 *   - Join (peer token): `sneakyLynkApi.joinRoom(id, anonymous)` (Supabase edge
 *     fn `video_join_room`) → { token, peer, user, room } — the SAME token path
 *     native uses.
 *   - Hand raise: `sneakyLynkApi.toggleHand(id, raised)`.
 *   - Leave/end: `sneakyLynkApi.leaveRoom(id)` (non-host) /
 *     `sneakyLynkApi.endRoom(id)` (host) + `useLynkHistoryStore.endRoom(...)`.
 *   - Hand-raise / chat / eject domain state = the SHARED `useRoomStore`.
 *
 * Web capture protection is DETERRENCE only: browsers offer no
 * equivalent of Android FLAG_SECURE or the iOS capture blackout, and macOS
 * screenshots (⌘⇧3/4/5) and Win+Shift+S are invisible to the page. The live
 * room uses `SecureCaptureBoundary` for what web can actually do: an
 * anti-capture wrapper, focus/visibility blackout, and context/copy/shortcut
 * blocking. The live video is intentionally free of repeated watermark text.
 *
 * Signals are TIERED (`useSecureCaptureGuard`): only PrintScreen keyup,
 * `beforeprint`, and Cmd/Ctrl+P notify the room. Blur and tab-switch blackout
 * locally and are never broadcast — a URL-bar click is not a recording, and
 * alleging one to the whole room (plus the host's DMs) was the bug this
 * replaced. Web never emits a recording event at all: it cannot detect one.
 *
 * The only ENFORCED tier is the app-only room: `video_join_room` refuses to
 * mint a peer token for a web client, so there is nothing here to protect.
 *
 * Law 3 (web): raw semantic HTML + Tailwind only (NativeWind interop off) — no
 * <View>/<Text>. State = Zustand (`useRoomUIStore` + shared `useRoomStore`, and
 * per-mount stores for the entry screen and the room; no useState). LISTS =
 * TanStack Virtual (the listener grid). Avatars are rounded SQUARES.
 * Navigation via solito `useRouter`; `id` via solito `useParams`.
 * bg #06070d, accent cyan #379ED8.
 */

import { useEffect, useRef, useCallback } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { useParams, useRouter, useSearchParams } from "solito/navigation";
import {
  ArrowLeft,
  Radio,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Hand,
  Camera as CameraIcon,
  CircleDot,
  PhoneOff,
  MessageCircle,
  Smartphone,
} from "lucide-react";
import { RoomHeader } from "../ui/web/room-header";
import { stageFloorClass } from "../ui/web/room-fit";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Dialog, RoomTimer } from "@dvnt/ui";
import { FishjamConference, pendingConference, type ConferenceGrant, type ConferenceMedia } from "@dvnt/app/lib/lynk/FishjamConference.web";
import { DeviceSelectors } from "../ui/web/DeviceSelectors";
import { useRoomAudioOutput } from "../hooks/use-room-audio-output.web";
import { PreJoinSetup } from "../ui/web/PreJoinSetup";
import { AudioRoomEntry } from "../ui/web/AudioRoomEntry";
import { CaptureErrorBanner } from "../ui/web/CaptureErrorBanner";
import { RoomRejoinAction } from "../ui/web/RoomRejoinAction";
import { useSpeakingDetection } from "@dvnt/app/lib/lynk/useSpeakingDetection.web";
import { useSpeakingPresence } from "@dvnt/app/lib/lynk/useSpeakingPresence";
import { speakingSenderId } from "@dvnt/app/lib/lynk/speaking-presence";
import { peerIdForMember } from "@dvnt/app/features/video/lynk-participants";
import type { LynkState } from "@dvnt/app/lib/lynk/lynkState";
import { useEntitlements } from "@dvnt/app/lib/subscription/use-entitlements";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { getLynkDisplayName } from "@dvnt/app/lib/branding/lynk-branding";
import { sneakyLynkApi } from "../api/supabase";
import { reportLynkRoom } from "../api/report-room";
import { getRoomEntryStatus } from "../room-entry-status";
import { eventWaitingCopy, roomUnavailableTitle } from "../ui/event-waiting-copy";
import { useEventLynkWaitingRoom } from "../hooks/useEventLynkWaitingRoom";
import { useFullRoomRetry } from "../hooks/useFullRoomRetry";
import { getSneakyUserLabel } from "../ui/user-labels";
import { roomDisplayAvatar } from "../api/room-appearance";
import { RoomAppearanceDisclosure } from "../ui/web/RoomAppearanceEditor";
import { PrivateRoomChatPanel } from "../ui/web/PrivateRoomChatPanel";
import { participantModeration } from "../ui/moderation-permissions";
import {
  bannerPhaseFor,
  useRoomSession,
  type RoomTransportStatus,
} from "../session/useRoomSession";
import { completePreJoin } from "../session/complete-prejoin";
import { getRoomEntryIdentity } from "../api/room-entry-identity";
import { roomShareCopy, shareRoomLink } from "../room-sharing";
import { isEventDoorRoomId } from "../event-door";
import { lynkRoomAppUrl, lynkRoomShareUrl, normalizeLynkRoomId } from "../room-links";
import { authenticatedLynkAccount } from "../room-entry-auth";
import { leaveRoomSafely } from "../session/leave-room";
import { withRoomAdmissionLock } from "../session/room-admission-lock";
import { useRoomHeartbeat } from "../hooks/useRoomHeartbeat";
import { shouldSendHeartbeat } from "../hooks/heartbeat-gate";
import { reportRoomToast } from "../api/report-room-toast";
import { useRoomReactions } from "../hooks/useRoomReactions";
import { buildHandQueue, HAND_QUEUE_COPY } from "../ui/hand-queue";
import {
  ChatPanel,
  DOCKED_PANEL_INSET,
  DOCKED_PANEL_OFFSET,
  HandQueuePanel,
  ParticipantsPanel,
  SidePanel,
  useDockedRoomPanels,
  SquareAvatar,
  type WebMember,
} from "../ui/web/room-panels";
import {
  ControlButton,
  ReactionsPicker,
  FloatingReactions,
  TimeUpDialog,
  VideoTile,
  type Tile,
} from "../ui/web/room-stage";
import { AudioRoomDock, AudioRoomStage } from "../ui/web/AudioRoomView";
import { isAudioRoomSpeaker, shouldUseAudioRoomView } from "../ui/audio-room";
import {
  applyHostMuteEvent,
  canSelfUnmute,
  HOST_MUTE_COPY,
} from "@dvnt/app/lib/video/host-mute";
import { EjectModal } from "../ui/EjectModal";
import type { EjectKind } from "../ui/EjectModal.types";
import { classifySneakyLynkError } from "../errors";
import { webJoinFeedback, webConnectionFeedback } from "../ui/web/room-status";
import { WEB_RELAY_RECOVERY_MS } from "@dvnt/app/lib/lynk/web-relay-recovery";
import { useVerifiedGate } from "@dvnt/app/lib/hooks/use-verified-gate";
import { videoApi } from "@dvnt/app/features/video/api";
import { useSneakyLynkCaptureBroadcast } from "../hooks/useSneakyLynkCaptureBroadcast";
import { useRoomChat } from "../hooks/useRoomChat";
import { useRoomLifecycle } from "../../video/useRoomLifecycle";
import { useRoomMembers } from "../hooks/useRoomMembers";
import { useRoomEntryScope } from "../hooks/useRoomEntryScope";
import type { SneakyUser } from "@dvnt/app/features/sneaky-lynk/types";
import { useRoomStore } from "../stores/room-store";
import { eventsApi } from "@dvnt/app/lib/api/events";
import { isPublisherRole } from "../publish-roles";
import { RoomViewport } from "../ui/web/RoomViewport";
import { RoomStage } from "../ui/web/RoomStage";
import { isEventRoom, parseHostDefault } from "../ui/room-stage-model";
import { encodeQualityPlan, speakingTileKeys } from "../ui/web/stage-wiring";
import { useLynkHistoryStore } from "../stores/lynk-history-store";
import { useSneakyLynkCaptureStore } from "@dvnt/app/lib/stores/sneaky-lynk-capture-store";
import { SecureCaptureBoundary } from "@dvnt/app/lib/secure-capture";
import { useRoomUIStore, type ModerationConfirm } from "../stores/room-ui-store";
import { createWebRoomStore, type WebRoomState } from "../stores/web-room-store";
import { createWebRoomEntryStore, type WebRoomEntryState } from "../stores/web-room-entry-store";

const ACCENT = "#379ED8";
const ROSE = "#FC253A";
const PURPLE = "#8A40CF";
/** Deviant gradient stop 3 — likes/social, and the raised-hand marker. */
const MAGENTA = "#FF5BFC";


/** A room member as projected for the web moderation panels — the web-safe
 *  shape returned by `videoApi.subscribeToMembers` / `getRoomMembers`. */

/**
 * Conference lifecycle → the session machine's vocabulary. `requesting-token` is a
 * connect step, not an idle one: the room is already trying, and reporting idle
 * would leave the banner silent through the slowest part of a join.
 */
const TRANSPORT_STATUS_BY_LYNK_STATE: Record<LynkState, RoomTransportStatus> = {
  idle: "idle",
  "requesting-token": "connecting",
  connecting: "connecting",
  live: "connected",
  reconnecting: "reconnecting",
  ended: "disconnected",
  error: "error",
};

/**
 * Room events that actually remove someone from the room.
 *
 * Deliberately a whitelist. The alternative — "anything targeted at me that I
 * did not otherwise handle" — is what ejected a user at the moment the host
 * promoted them.
 */
const EJECT_EVENT_TYPES = new Set(["eject", "member_kicked", "member_banned"]);

/** Seconds a user gets to read "this Lynk ended" before we take them out. */
const ROOM_ENDED_GRACE_SECONDS = 10;

/** Where a finished room returns you: the Lynks tab of the inbox, not whichever tab was last open. */
const LYNKS_LIST_ROUTE = "/feed/messages?tab=lynk";

function isClosedRoomError(message?: string | null) {
  if (!message) return false;
  return /no longer open|already ended|has ended|room not found|not found/i.test(message);
}

// ── <video> tile — binds a MediaStream imperatively (no useState) ─────────────

// Rounded-SQUARE avatar (never circular).



// ─────────────────────────────────────────────────────────────────────────────
// WEB room hooks — encapsulate the SHARED realtime/data wiring the native
// room mounts via ChatSheet / HandQueueSheet / RoomParticipantsSheet / EjectModal
// (same Supabase channels + edge fns), so the screen body stays declarative.
// Each hook keeps its own state in a store created per call (the
// useRoomReactions precedent).
// ─────────────────────────────────────────────────────────────────────────────

/** Roster reads start after server admission and reconcile on every reconnect. */
function useRoomMembersSync(roomId: string, localUserId: string | undefined, enabled: boolean) {
  const { members: roster, error, ready } = useRoomMembers(roomId, localUserId, enabled);
  const members: WebMember[] = roster.map((m) => ({ ...m, handRaised: !!m.handRaised }));
  const setRaisedHands = useRoomStore((s) => s.setRaisedHands);
  useEffect(() => {
    if (error) useUIStore.getState().showToast("error", "Reconnecting participants", "The room roster couldn't refresh. We'll keep trying.");
  }, [error]);
  useEffect(() => {
    const hands: Record<string, boolean> = {};
    for (const m of members) if (m.handRaised && m.status === "active" && m.userId !== localUserId) hands[m.userId] = true;
    setRaisedHands(hands);
  }, [roster, localUserId, setRaisedHands]);
  return { members, error, ready };
}

/** Host-moderation watcher — `videoApi.subscribeToRoomEvents`.
 *
 *  Reports which of kick / ban / room-ended happened so EjectModal can render
 *  the difference, and applies host mute. Web previously subscribed for ejects
 *  only, so `mute_peer` and `mute_all` fell on the floor: a host muting a web
 *  participant got a "Participant has been muted" toast while that
 *  participant's microphone kept publishing. */
function useRoomModerationWatcher(
  roomId: string,
  userId: string | undefined,
  isHost: boolean,
  hostMuteLocked: boolean,
  // Structured, not pre-flattened: kick, ban and room-ended are three
  // different facts and the modal renders each differently.
  onEject: (kind: EjectKind, reason?: string) => void,
  /** Called only when the local participant's host lock changes. */
  onHostMute: (locked: boolean) => void,
) {
  const onEjectRef = useRef(onEject);
  onEjectRef.current = onEject;
  const onHostMuteRef = useRef(onHostMute);
  onHostMuteRef.current = onHostMute;
  const isHostRef = useRef(isHost);
  isHostRef.current = isHost;
  const hostMuteLockedRef = useRef(hostMuteLocked);
  hostMuteLockedRef.current = hostMuteLocked;
  useEffect(() => {
    if (!roomId || !userId) return;
    const unsubscribe = videoApi.subscribeToRoomEvents(
      roomId,
      userId,
      (event) => {
        if (event.type === "room_ended") {
          onEjectRef.current("room_ended");
          return;
        }
        // Host moderation. Web listened for none of these, so a host muting a
        // web participant was silently a no-op — the host was told it worked
        // and the microphone kept running. The lock rule is shared with native
        // (lib/video/host-mute): mute stops publishing AND blocks self-unmute.
        // Release never changes the guest's own on/off choice.
        if (
          event.type === "mute_peer" ||
          event.type === "mute_all" ||
          event.type === "unmute_peer" ||
          event.type === "unmute_all"
        ) {
          const ctx = { isHost: isHostRef.current, targetsSelf: event.targetId === userId };
          const previous = { locked: hostMuteLockedRef.current };
          const next = applyHostMuteEvent(previous, event.type, ctx);
          if (next !== previous) {
            hostMuteLockedRef.current = next.locked;
            onHostMuteRef.current(next.locked);
          }
          return;
        }
        // ONLY these three are ejections. This used to be a catch-all — any
        // targeted event the branches above did not claim was treated as a
        // kick — so `role_changed` ejected the user it was promoting. Being
        // made a co-host tore your transport down and showed you a "removed
        // from the room" modal. The native leg never had this: it uses an
        // explicit switch (useVideoRoom.handleRoomEvent).
        //
        // `video_kick_user` emits `eject` + `member_kicked`; `video_ban_user`
        // emits `eject` + `member_banned`. Everything else targeted at us —
        // role_changed, member_joined, token_issued — is not an ejection.
        if (EJECT_EVENT_TYPES.has(event.type) && event.targetId === userId) {
          const payload = event.payload as { action?: string; reason?: string } | undefined;
          onEjectRef.current(payload?.action === "ban" ? "ban" : "kick", payload?.reason);
        }
      },
    );
    return unsubscribe;
  }, [roomId, userId]);
}

function CaptureNotificationBannerWeb() {
  const current = useSneakyLynkCaptureStore((s) => s.currentCapture);
  if (!current) return null;

  const isRecording = current.kind === "recording_start";
  const isSelf = current.isSelf;
  const iconClass = isSelf ? "text-[#379ED8]" : "text-[#FC253A]";
  const shellClass = isSelf
    ? "border-[#379ED8]/35 bg-[#08131a]/95"
    : "border-[#FC253A]/40 bg-[#16070b]/95";
  // Copy stays honest: nothing here is blocked. A screenshot that reaches this
  // banner already happened — what we do is attribute it. (Recording variants
  // only ever arrive from a remote NATIVE peer; web cannot detect recording
  // and never emits it — see `useSecureCaptureGuard`.)
  const title = isSelf
    ? isRecording
      ? "You're recording"
      : "You took a screenshot"
    : isRecording
      ? `${current.actorUsername} is recording`
      : `${current.actorUsername} took a screenshot`;
  const body = isSelf ? "Everyone in the room was notified." : "The room was notified.";

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 top-0 z-[70] flex justify-center px-4"
      style={{ paddingTop: "calc(env(safe-area-inset-top) + 14px)" }}
    >
      <div className={`flex max-w-[92vw] items-center gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-xl ${shellClass}`}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/8 ${iconClass}`}>
          {isRecording ? <CircleDot size={17} /> : <CameraIcon size={17} />}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-white">{title}</span>
          <span className="mt-0.5 block text-xs font-medium text-white/60">{body}</span>
        </span>
      </div>
    </div>
  );
}

// ── Floating reactions overlay (emoji rise + fade) ────────────────────────────

// ── Reaction bar (emoji quick-row) ────────────────────────────────────────────

// ── Side-panel shell (web replacement for native bottom-sheets) ───────────────

// ── Chat panel (room comments) ────────────────────────────────────────────────

// ── Hand-queue panel (host moderation, FIFO order) ────────────────────────────

// ── Participants panel (host: mute / promote / remove) ────────────────────────

// ── Duration-limit paywall (web equivalent of SneakySubscriptionModal) ────────

// ── Stage tile (one participant). `large` = featured host/co-host (wide,
//    top-of-stage); otherwise a compact square in the grid below. ─────────────

// Before admission there is no conference; nothing connects or captures.
const idleConference: ConferenceMedia = { ...pendingConference, state: "idle" };

// ── Inner room (Fishjam conference + the Supabase room domain) ──────────────
function RoomInner({
  id,
  paramTitle,
  roomHasVideo,
  isCreator,
  eventSharePath,
  eventRoom = false,
  onRejoin,
}: {
  id: string;
  paramTitle?: string;
  roomHasVideo: boolean;
  isCreator: boolean;
  eventSharePath?: string;
  eventRoom?: boolean;
  onRejoin: (cameraOn: boolean) => boolean;
}) {
  const router = useRouter();
  const authUser = useAuthStore((s) => s.user);
  const showToast = useUIStore((s) => s.showToast);
  const accountKey = useAuthStore((state) => authenticatedLynkAccount(state) ?? "");
  // RoomInner is keyed by room and account; its store lives exactly as long.
  const roomStoreRef = useRef<StoreApi<WebRoomState> | null>(null);
  if (roomStoreRef.current === null) {
    roomStoreRef.current = createWebRoomStore({ pageActive: typeof document === "undefined" || document.visibilityState !== "hidden" });
  }
  const roomStore = roomStoreRef.current;
  const {
    setAdmission, updateAdmission, setConferenceSnapshot, setRelaySlow, bumpRecoveryAttempt, setVideoPanelKey,
    bumpJoinAttempt, setJoinFailure, setPageActive, setShowEndConfirm, setLynkEvent, setIsLeaving,
    setModerationPending, setReceiveQualities,
  } = roomStore.getState();
  const admission = useStore(roomStore, (s) => s.admission);
  const admitted = admission?.owner === accountKey && !!accountKey;
  const conference = admitted ? admission?.conference : undefined;
  const conferenceSnapshot = useStore(roomStore, (s) => s.conferenceSnapshot);
  const onConferenceMedia = useCallback((media: ConferenceMedia) => {
    if (!conference) return;
    setConferenceSnapshot({ peerId: conference.peerId, media });
  }, [conference?.peerId, setConferenceSnapshot]);
  const rtcMedia = conference && conference.peerId === conferenceSnapshot?.peerId ? conferenceSnapshot.media : null;
  const endRoomHistory = useLynkHistoryStore((s) => s.endRoom);

  const setServerEndsAt = useRoomUIStore((s) => s.setServerEndsAt);

  // ── Media transport (Fishjam conference) ──────────────────────────────────
  // The role and the peer grant only exist once `video_join_room` resolves,
  // so `canPublish` is false until then and the camera and microphone stay
  // closed.
  const joinCameraOn = useRoomUIStore((s) => s.joinCameraOn);
  const joinMicOn = useRoomUIStore((s) => s.joinMicOn);
  const localRole = useRoomUIStore((s) => s.localRole);
  // Connect every admitted participant to Fishjam, but only the
  // authoritative host/co-host/speaker can open a microphone in audio mode.
  const { members, ready: rosterReady, error: rosterError } = useRoomMembersSync(id, admission?.user.id, admitted);
  const roomSnapshot = useRoomUIStore((s) => s.roomSnapshot);
  const audioRoomView = shouldUseAudioRoomView(roomSnapshot?.hasVideo);
  const canSpeak = audioRoomView ? isAudioRoomSpeaker : isPublisherRole;
  const canPublish = admitted && canSpeak(localRole);
  const cameraDeviceId = useRoomUIStore(s => s.cameraDeviceId);
  const microphoneDeviceId = useRoomUIStore(s => s.microphoneDeviceId);
  const isDeviceSettingsOpen = useRoomUIStore(s => s.isDeviceSettingsOpen);
  const setDeviceSettingsOpen = useRoomUIStore(s => s.setDeviceSettingsOpen);
  const moderationConfirm = useRoomUIStore(s => s.moderationConfirm);
  const setModerationConfirm = useRoomUIStore(s => s.setModerationConfirm);
  const moderationConfirmResolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const reportRoomStep = useRoomUIStore(s => s.reportRoomStep);
  const setReportRoomStep = useRoomUIStore(s => s.setReportRoomStep);
  const audioOutput = useRoomAudioOutput();
  const audioOutputState = useRoomUIStore(state => state.audioOutputState);
  const lynk = conference ? (rtcMedia ?? pendingConference) : idleConference;

  // Admission and capture remain intact while the media connection is retried.
  const relaySlow = useStore(roomStore, (s) => s.relaySlow);
  const recoveryAttempt = useStore(roomStore, (s) => s.recoveryAttempt);
  const relayUnhealthy = admitted && lynk.state !== "live" && lynk.state !== "ended";
  useEffect(() => {
    setRelaySlow(false);
    if (!relayUnhealthy) return;
    // Status can alternate during backoff; don't restart the countdown on each attempt.
    const timer = window.setTimeout(() => setRelaySlow(true), WEB_RELAY_RECOVERY_MS);
    return () => window.clearTimeout(timer);
  }, [relayUnhealthy, recoveryAttempt, setRelaySlow]);
  const retryMedia = useCallback(() => {
    if (!relayUnhealthy) return;
    setRelaySlow(false);
    bumpRecoveryAttempt();
    lynk.retryMedia();
  }, [relayUnhealthy, lynk.retryMedia, bumpRecoveryAttempt, setRelaySlow]);

  // Same session machine as native, fed from the conference lifecycle. It owns
  // "is this room live" and the observability seam follows it.
  //
  // No `onReconnect`: the conference client retries its own socket; when it
  // gives up, the room's Reconnect re-runs admission for a fresh grant
  // (`refreshConferenceGrant`).
  const session = useRoomSession(
    TRANSPORT_STATUS_BY_LYNK_STATE[lynk.state] ?? "idle",
  );
  // Keeps this member fresh so the browse list stops showing the room as Live
  // once everyone has gone. Tied to the session, not the mount: a room that is
  // still joining should not yet advertise a live host.
  // Heartbeat runs below, once joinFailure exists: a guest refused with
  // room_full must not heartbeat from the full-room sheet.

  // Shared sneaky-lynk room-domain state.
  const isHandRaised = useRoomStore((s) => s.isHandRaised);
  const setIsHandRaised = useRoomStore((s) => s.setIsHandRaised);
  const resetRoomStore = useRoomStore((s) => s.reset);
  const isChatOpen = useRoomStore((s) => s.isChatOpen);
  const openChat = useRoomStore((s) => s.openChat);
  const closeChat = useRoomStore((s) => s.closeChat);
  const isHandQueueOpen = useRoomStore((s) => s.isHandQueueOpen);
  const openHandQueue = useRoomStore((s) => s.openHandQueue);
  const closeHandQueue = useRoomStore((s) => s.closeHandQueue);
  const raisedHandOrder = useRoomStore((s) => s.raisedHandOrder);
  // Lowering a hand is local moderation state, exactly as on native
  // (handleLowerHand / handleLowerAll) — no server round-trip.
  const setRaisedHand = useRoomStore((s) => s.setRaisedHand);
  const clearRaisedHands = useRoomStore((s) => s.clearRaisedHands);

  // Web UI/connection phase store (no useState).
  const phase = useRoomUIStore((s) => s.phase);
  const joinAnonymous = useRoomUIStore((s) => s.joinAnonymous);
  const closedReason = useRoomUIStore((s) => s.closedReason);
  const isMicOn = useRoomUIStore((s) => s.isMicOn);
  const isCameraOn = useRoomUIStore((s) => s.isCameraOn);
  const setInitStarted = useRoomUIStore((s) => s.setInitStarted);
  const setPhase = useRoomUIStore((s) => s.setPhase);
  const setRoomSnapshot = useRoomUIStore((s) => s.setRoomSnapshot);
  const setClosed = useRoomUIStore((s) => s.setClosed);
  const setAppOnlyPhase = useRoomUIStore((s) => s.setAppOnly);
  const setErrorState = useRoomUIStore((s) => s.setError);
  const setMicOn = useRoomUIStore((s) => s.setMicOn);
  const hostMuteLocked = useRoomUIStore((s) => s.hostMuteLocked);
  const setHostMuteLocked = useRoomUIStore((s) => s.setHostMuteLocked);
  const setCameraOn = useRoomUIStore((s) => s.setCameraOn);

  // Web-only moderation/paywall surfaces (Law 3: panels/dialogs, not sheets).
  const isParticipantsOpen = useRoomUIStore((s) => s.isParticipantsOpen);
  const setParticipantsOpen = useRoomUIStore((s) => s.setParticipantsOpen);
  const panelsDocked = useDockedRoomPanels();
  const videoPanelKey = useStore(roomStore, (s) => s.videoPanelKey);
  const directChatTarget = useStore(roomStore, (s) => s.directChatTarget);
  const setDirectChatTarget = useStore(roomStore, (s) => s.setDirectChatTarget);
  // A docked panel leaves every other toggle reachable, so opening one has to
  // close the rest itself: the column holds one panel, never a stack.
  const showPanel = useCallback((panel: "chat" | "hands" | "participants" | "devices" | "video", videoKey: string | null = null) => {
    setVideoPanelKey(panel === "video" ? videoKey : null);
    useRoomUIStore.getState().setTileControlsKey(null);
    setDirectChatTarget(null);
    if (panel === "chat") openChat(); else closeChat();
    if (panel === "hands") openHandQueue(); else closeHandQueue();
    setParticipantsOpen(panel === "participants");
    setDeviceSettingsOpen(panel === "devices");
  }, [openChat, closeChat, openHandQueue, closeHandQueue, setParticipantsOpen, setDeviceSettingsOpen, setVideoPanelKey, setDirectChatTarget]);
  const isPaidHost = useRoomUIStore((s) => s.isPaidHost);
  const setIsPaidHost = useRoomUIStore((s) => s.setIsPaidHost);
  const timerStartedAt = useRoomUIStore((s) => s.timerStartedAt);
  const serverEndsAt = useRoomUIStore((s) => s.serverEndsAt);
  const setTimerStartedAt = useRoomUIStore((s) => s.setTimerStartedAt);
  const showTimeUp = useRoomUIStore((s) => s.showTimeUp);
  const setShowTimeUp = useRoomUIStore((s) => s.setShowTimeUp);
  const eject = useRoomUIStore((s) => s.eject);
  const setEject = useRoomUIStore((s) => s.setEject);
  const ejectCountdown = useRoomUIStore((s) => s.ejectCountdown);
  const setEjectCountdown = useRoomUIStore((s) => s.setEjectCountdown);

  // Stable ref so callbacks/effects never capture a stale transport object —
  // the hook's callbacks are not identity-stable across a reconnect.
  const lynkRef = useRef(lynk);
  lynkRef.current = lynk;
  const setLocalRole = useRoomUIStore((s) => s.setLocalRole);
  const setLocalUserId = useRoomUIStore((s) => s.setLocalUserId);
  /**
   * Who WE are, per the server. `authUser.id` is a different value from
   * `video_room_members.user_id`, which made every self-comparison in this
   * screen silently false: the host saw a second tile of themselves in the
   * grid, and a promoted co-host never found their own row to learn the new
   * role. Falls back to the auth id only until the join response lands.
   */
  const localUserId = admitted ? admission?.user.id : undefined;
  const isHostRef = useRef(isCreator);
  // Host exit, bulk controls and queue visibility follow current server role,
  // not only the first admission response. An inactive actor has no authority.
  isHostRef.current = admitted && (rosterReady
    ? members.some(member => member.userId === localUserId && member.status === "active" && member.role === "host")
    : localRole === "host");
  // Per-MOUNT join guard. Must be a local ref, NOT the global store's
  // `initStarted`: RoomInner is a child of SneakyLynkRoomScreen, and React runs
  // child effects before parent effects, so this effect would read a STALE
  // global `initStarted=true` left by a previous room entry (before the parent's
  // pre-join reset runs) and skip the join entirely — the room then mounts but
  // never calls video_join_room. A ref is fresh on every mount.
  const joinFiredRef = useRef(false);
  // Bumped by the waiting room to re-run the join effect after a host starts.
  const joinAttempt = useStore(roomStore, (s) => s.joinAttempt);
  const joinFailure = useStore(roomStore, (s) => s.joinFailure);
  // A guest refused with room_full stays in `joining`; the gate keeps the
  // full-room sheet from heartbeating a room it never entered.
  useRoomHeartbeat(id, shouldSendHeartbeat(session, joinFailure, admitted));
  const joinCompletedRef = useRef(false);
  const currentAccountKeyRef = useRef(accountKey);
  currentAccountKeyRef.current = accountKey;
  const accountEpochRef = useRef(0);
  const fullRoomStopRef = useRef<() => void>(() => {});
  const roomMountedRef = useRef(true);
  const pageActive = useStore(roomStore, (s) => s.pageActive);
  useEffect(() => {
    roomMountedRef.current = true;
    const update = () => {
      const visible = document.visibilityState !== "hidden";
      // Revoke synchronously: hidden→visible in one React batch must not
      // revive permission for an outstanding automatic admission.
      if (!visible) fullRoomStopRef.current();
      setPageActive(visible);
    };
    document.addEventListener("visibilitychange", update);
    const unsubscribe = useAuthStore.subscribe((next, previous) => {
      if (authenticatedLynkAccount(next) !== authenticatedLynkAccount(previous)) {
        accountEpochRef.current += 1;
        currentAccountKeyRef.current = authenticatedLynkAccount(next) ?? "";
        fullRoomStopRef.current();
      }
    });
    return () => {
      roomMountedRef.current = false;
      unsubscribe();
      document.removeEventListener("visibilitychange", update);
    };
  }, [setPageActive]);
  type RetryOutcome = "joined" | "full" | "stopped";
  const pendingFullRetryRef = useRef<{
    isCurrent: () => boolean;
    resolve: (outcome: RetryOutcome) => void;
  } | null>(null);
  const fullRoomRetry = useFullRoomRetry({
    roomKey: `${accountKey}:${id}`,
    eligible: joinFailure?.reason === "room_full" && !admitted && !eject,
    active: pageActive,
    onCancelAttempt: () => {
      if (roomMountedRef.current && !joinCompletedRef.current) setPhase("error");
    },
    onAttempt: ({ isCurrent }) => new Promise<RetryOutcome>((resolve) => {
      if (!isCurrent() || pendingFullRetryRef.current || useRoomUIStore.getState().phase !== "error") {
        resolve("stopped");
        return;
      }
      pendingFullRetryRef.current = { isCurrent, resolve };
      joinFiredRef.current = false;
      joinCompletedRef.current = false;
      setPhase("joining");
      bumpJoinAttempt();
    }),
  });
  fullRoomStopRef.current = fullRoomRetry.stop;

  // Local identity projected as a SneakyUser for reactions/chat authorship.
  const currentUser: SneakyUser = admitted && admission ? admission.user : {
    id: "", username: "", displayName: "", avatar: "", isVerified: false,
  };

  // Until admission returns the server identity, do not attribute capture
  // to an account that requested anonymity or is entering an event Lynk.
  const boundaryAnonymous = admitted ? currentUser.isAnonymous === true : joinAnonymous || eventRoom;

  // Shared realtime/data wiring (same channels + edge fns as the native room).
  // GPU reactions raise the concurrent cap to 50; the DOM path stays at 6
  // because each reaction there is a keyframed <span>. Only flips true once the
  // overlay has a device, an atlas and a pipeline — any failure keeps the DOM
  // path exactly as it was.
  const { reactions, sendReaction } = useRoomReactions({
    roomId: admitted ? id : "",
    currentUser,
  });
  const { comments, send: sendChat, error: chatError, loading: chatLoading } = useRoomChat({ roomId: id, currentUser, enabled: admitted });

  // The roster carries host decisions without making the listener rejoin.
  // On demotion forget all mic intent, so another invitation can't reopen it.
  useEffect(() => {
    const me = members.find((m) => m.userId === localUserId && m.status === "active");
    if (!me?.role || me.role === localRole) return;
    if (audioRoomView) {
      if (!isAudioRoomSpeaker(me.role)) lynkRef.current.setMicEnabled(false);
      if (isAudioRoomSpeaker(me.role)) setIsHandRaised(false);
      if (me.role === "speaker" && !isAudioRoomSpeaker(localRole)) {
        showToast("info", "You’re a speaker", "Your mic is still off. Unmute when you’re ready.");
      }
    }
    setLocalRole(me.role);
  }, [members, localUserId, localRole, audioRoomView, setIsHandRaised, setLocalRole, showToast]);
  const captureBroadcast = useSneakyLynkCaptureBroadcast({
    roomId: id,
    roomTitle: roomSnapshot?.title || paramTitle || undefined,
    localUserId: currentUser.id,
    localUsername: currentUser.displayName || currentUser.username,
    hostUserId: roomSnapshot?.host?.id,
    attributable: !currentUser.isAnonymous,
    realUsername: authUser?.username ?? undefined,
  });

  const { notifyEnded } = useRoomLifecycle({
    roomId: id, userId: localUserId, enabled: admitted,
    connectionStatus: TRANSPORT_STATUS_BY_LYNK_STATE[lynk.state],
    onEnded: () => {
      setAdmission(null);
      lynkRef.current.end();
      setMicOn(false);
      setCameraOn(false);
      setEject({ kind: "room_ended" });
    },
  });

  // isHostRef, not the derived `isHost` below it: the ref is kept current from
  // the peer's server role (line ~1219) and is the value in scope this early.
  useRoomModerationWatcher(id, localUserId, isHostRef.current, hostMuteLocked, (kind, reason) => {
    if (kind === "room_ended") { notifyEnded(); return; }
    setAdmission(null);
    try {
      lynkRef.current.end();
    } catch {
      // ignore
    }
    setEject({ kind, reason });
  },
  (locked) => {
    // The host lock pauses sending, not the guest's mic choice. Releasing it
    // cannot turn on a mic the guest left off or turned off while paused.
    setHostMuteLocked(locked);
    if (locked) {
      lynkRef.current.pauseMicForHost();
      setMicOn(false);
      showToast("info", "Muted by host", lynkRef.current.micEnabled
        ? HOST_MUTE_COPY.paused
        : HOST_MUTE_COPY.mutedByHost);
    } else {
      showToast("info", "Host mute lifted", lynkRef.current.micEnabled
        ? HOST_MUTE_COPY.resumed
        : HOST_MUTE_COPY.released);
    }
  });

  // ── JOIN: `video_join_room` → roster, role, deadline. NOT the media path.
  //    It also returns the conference peer grant for this account. ─────────
  useEffect(() => {
    if (joinFiredRef.current || !id || !accountKey) return;
    joinFiredRef.current = true;
    setInitStarted(true);
    let cancelled = false;
    const ownerEpoch = accountEpochRef.current;
    const isOwnerCurrent = () => roomMountedRef.current && accountEpochRef.current === ownerEpoch && currentAccountKeyRef.current === accountKey && authenticatedLynkAccount(useAuthStore.getState()) === accountKey;
    const fullAttempt = pendingFullRetryRef.current;
    pendingFullRetryRef.current = null;
    let fullAttemptSettled = false;
    const finishFullAttempt = (outcome: RetryOutcome) => {
      if (fullAttemptSettled) return;
      fullAttemptSettled = true;
      fullAttempt?.resolve(outcome);
    };
    const attemptCurrent = () => !cancelled && isOwnerCurrent() && (!fullAttempt || (fullAttempt.isCurrent() && document.visibilityState !== "hidden"));
    if (!fullAttempt) setJoinFailure(null);
    // Own the timeout with this request. A late admission result must not turn
    // capture on after the person has already been shown a failed attempt.
    const timeout = setTimeout(() => {
      if (cancelled || joinCompletedRef.current) return;
      cancelled = true;
      setJoinFailure(null);
      setErrorState("The join request timed out. Check your connection and try again.");
    }, 25000);

    withRoomAdmissionLock(accountKey, id, async () => {
      if (!attemptCurrent()) { finishFullAttempt("stopped"); return; }
      setPhase("joining");
      const result = await sneakyLynkApi.joinRoom(id, joinAnonymous, { isCurrent: attemptCurrent, mediaTransportVersion: 1 });
      clearTimeout(timeout);
      if (!attemptCurrent()) {
        // An opted-in attempt can finish after Stop or tab hiding. Never
        // apply that admission or start media. Keep its retry lock until the
        // abandoned seat is released, and never leave using a new account.
        if (fullAttempt && result.ok && isOwnerCurrent() && !joinCompletedRef.current) {
          await sneakyLynkApi.leaveRoom(id, { isCurrent: () => isOwnerCurrent() && !joinCompletedRef.current });
        }
        if (fullAttempt && isOwnerCurrent() && !joinCompletedRef.current) setPhase("error");
        finishFullAttempt("stopped");
        return;
      }

      if (!result.ok || !result.data) {
        const msg = result.error?.message || "Failed to join Lynk";
        const classified = classifySneakyLynkError(
          result.error?.code,
          msg,
          result.error?.detail,
        );
        // App-only room: the edge function refused a peer token because we're
        // a browser. Not a failure to retry — a routing fact with its own
        // surface, so it gets a dedicated phase rather than the error screen.
        if (classified.reason === "app_only") {
          setAppOnlyPhase();
        } else if (classified.reason === "waiting_for_host") {
          // Event Lynk not started yet: the waiting room below heartbeats
          // and re-runs this join once the host starts.
          setPhase("waiting");
        } else if (isClosedRoomError(msg)) {
          setClosed("This Lynk has ended and can't be reopened.");
        } else {
          setJoinFailure(classified);
          setErrorState(classified.body);
        }
        finishFullAttempt(classified.reason === "room_full" ? "full" : "stopped");
        return;
      }

      const { peer, user: joinedUser, room } = result.data;
      if (room.hasVideo === false && joinedUser.isAnonymous && room.eventLinked !== true) {
        const refusal = classifySneakyLynkError("forbidden", undefined, { reason: "audio_existing_alias" });
        setJoinFailure(refusal);
        setErrorState(refusal.body);
        finishFullAttempt("stopped");
        return;
      }
      if (room.mediaTransport !== "fishjam-webrtc" || room.id !== id || !room.fishjamRoomId || !room.fishjamAppId ||
          !peer.id || !result.data.token || !isPublisherRole(peer.role)) {
        setErrorState("The room could not establish a verified video connection.");
        finishFullAttempt("stopped");
        return;
      }
      const conferenceGrant: ConferenceGrant = { roomId: room.fishjamRoomId, appId: room.fishjamAppId, peerId: peer.id, token: result.data.token };
      // The server's session deadline (video_rooms.ends_at). `undefined` means
      // a backend predating the gate, and the entitlement fallback below still
      // applies; `null` means unlimited; a value means count down to THIS.
      setServerEndsAt(room.endsAt ?? null);
      setRoomSnapshot({
        id: room.id,
        createdBy: "",
        title: room.title,
        topic: room.topic,
        description: room.description,
        isLive: true,
        hasVideo: room.hasVideo,
        isPublic: room.isPublic ?? false,
        status: "open",
        createdAt: new Date().toISOString(),
        host: {
          id: joinedUser.id,
          username: joinedUser.username,
          displayName: joinedUser.displayName,
          avatar: joinedUser.avatar,
          isVerified: joinedUser.isVerified,
        },
        speakers: [],
        listeners: 0,
        fishjamRoomId: room.fishjamRoomId,
        mediaTransport: room.mediaTransport,
      });
      setLocalUserId(joinedUser.id);
      setAdmission({ owner: accountKey, user: joinedUser, conference: conferenceGrant });
      isHostRef.current = peer.role === "host";

      setPhase("connecting");
      // Publishing the role is what starts the transport: `canPublish` flips,
      // the publish token mints, and the go-live effect below fires. A listener
      // keeps `canPublish` false and only ever subscribes.
      setLocalRole(peer.role);
      joinCompletedRef.current = true;
      finishFullAttempt("joined");
    }).catch(() => {
      clearTimeout(timeout);
      if (attemptCurrent()) {
        setJoinFailure(null);
        setErrorState("Couldn't join this Lynk. Check your connection and try again.");
      } else if (fullAttempt && isOwnerCurrent() && !joinCompletedRef.current) {
        setPhase("error");
      }
      finishFullAttempt("stopped");
    });

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      // A join that never resolved must not leave its guard standing.
      //
      // React StrictMode replays initial effects. Reset only the unfinished
      // entry guard. Media metadata is deliberately not a dependency: a camera
      // capability change must never replace an owned full-room admission.
      if (!joinCompletedRef.current) joinFiredRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, accountKey, joinAnonymous, joinAttempt]);

  // Waiting room: heartbeat until the host starts, then run the join above
  // again so video_join_room still applies bans, capacity and verification.
  const eventWaiting = useEventLynkWaitingRoom({
    roomId: id,
    enabled: phase === "waiting",
    onAdmitted: () => {
      joinFiredRef.current = false;
      bumpJoinAttempt();
    },
    onRefused: (message) => setClosed(message),
  });
  // Event rooms open in the Hosts view (resolveView rule 3). The waiting room
  // learns it before admission; the room snapshot carries it when listed.
  // A latch, not state: the hook clears its event once admitted.
  const eventRoomSeenRef = useRef(false);
  if (eventWaiting?.event?.sneakyLynkEvent) eventRoomSeenRef.current = true;
  const stageIsEvent = eventRoomSeenRef.current || isEventRoom(roomSnapshot);
  const stageHostDefault = parseHostDefault(roomSnapshot?.hostDefaultView);

  // ── Go live ───────────────────────────────────────────────────────────────
  // Publishing starts once we hold BOTH a publish-capable role and a minted
  // token. `goLive` no-ops without a token and changes identity when one
  // arrives, so this re-runs exactly once more at that point. Same effect as
  // the native room — deliberately NOT called inside the join effect, where
  // `lynkRef` still holds the render whose token was null.
  useEffect(() => {
    if (!canPublish || lynk.isLive) return;
    void lynk.goLive();
  }, [canPublish, lynk.isLive, lynk.goLive]);

  /**
   * Arrive the way you said you would.
   *
   * The pre-join screen asks whether your camera and mic are on; the room
   * used to start both regardless, so the answer was decoration and you
   * walked in live having just said you did not want to. Applied ONCE, when
   * publishing becomes possible — after that the in-room controls own it.
   */
  // Capture the reviewed entry choices once; later role changes must not
  // replay them. UI resets belong to the parent entry scope, not this child
  // cleanup: StrictMode replays child effects while the same entry stays active.
  const joinPrefsRef = useRef({ camera: joinCameraOn, mic: joinMicOn });
  const joinPrefsAppliedRef = useRef(false);
  useEffect(() => {
    if (!canPublish || (conference && !rtcMedia) || joinPrefsAppliedRef.current) return;
    joinPrefsAppliedRef.current = true;
    lynkRef.current.setCameraEnabled(joinPrefsRef.current.camera && roomHasVideo);
    lynkRef.current.setMicEnabled(!audioRoomView && joinPrefsRef.current.mic && !hostMuteLocked);
    // RoomInner is keyed by room/account. Within that lifetime, role changes
    // must preserve the user's latest intent, not replay the pre-join choices.
    // Device reconstruction retains the hook flags; it needs no preference reset.
  }, [canPublish, roomHasVideo, audioRoomView, hostMuteLocked, conference, rtcMedia]);

  // ── Room phase ────────────────────────────────────────────────────────────
  // Being IN the room is a Supabase fact (`video_join_room` resolved a role),
  // not a media fact. Gating the whole screen on media meant a listener — who
  // never publishes, and whose room may have nobody on air yet — sat on a
  // full-screen spinner with a working roster and chat behind it. Transport
  // health is shown in the room header, separately from admission.
  useEffect(() => {
    if (phase === "closed" || phase === "prejoin" || (!admitted && phase === "error")) return;
    if (admitted && localRole) setPhase("connected");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lynk.state, lynk.error, localRole, admitted]);

  // The transport owns capture; mirror it into the UI store so the mic/camera
  // buttons can never drift from what is actually being published.
  useEffect(() => {
    setMicOn(!hostMuteLocked && lynk.microphoneActive && !lynk.microphoneError && canPublish);
  }, [hostMuteLocked, lynk.microphoneActive, lynk.microphoneError, canPublish, setMicOn]);

  useEffect(() => {
    setCameraOn(lynk.cameraActive && !lynk.cameraError && canPublish && roomHasVideo);
  }, [lynk.cameraActive, lynk.cameraError, canPublish, roomHasVideo, setCameraOn]);

  // An audio-only room must never open the camera. Set before the role lands,
  // so the conference never sees `cameraEnabled` true.
  useEffect(() => {
    if (!roomHasVideo) lynkRef.current.setCameraEnabled(false);
  }, [roomHasVideo]);

  /**
   * The host ended the room: count down, then leave on the user's behalf.
   *
   * A room that has ended has nothing left to look at, and making someone
   * acknowledge a dead room before it will let them out is a chore. Ten seconds
   * is long enough to read what happened and still tap through early — the
   * button stays live the whole time, so this shortens the exit rather than
   * taking it over.
   *
   * ONLY `room_ended`. A kick or a ban has to be read; hurrying someone off that
   * screen is how they end up not knowing why they cannot rejoin.
   */
  useEffect(() => {
    if (eject?.kind !== "room_ended") {
      setEjectCountdown(null);
      return;
    }
    setEjectCountdown(ROOM_ENDED_GRACE_SECONDS);
    const tick = setInterval(() => {
      const next = (useRoomUIStore.getState().ejectCountdown ?? 1) - 1;
      setEjectCountdown(next);
      if (next <= 0) {
        clearInterval(tick);
        leaveForLynksRef.current();
      }
    }, 1000);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eject?.kind]);

  // ── Cleanup on unmount (mirrors native leave/reset) ───────────────────────
  // The conference tears its own connection down on unmount; this is belt
  // and braces plus the domain reset. A stream still publishing after you
  // navigate away is a privacy incident, so it is called explicitly.
  useEffect(() => {
    return () => {
      try {
        lynkRef.current.end();
      } catch {
        // ignore
      }
      resetRoomStore();
    };
  }, [resetRoomStore]);

  // ── Controls ──────────────────────────────────────────────────────────────
  const toggleMic = useCallback(() => {
    // Muting yourself is always allowed. Turning the microphone back ON is not,
    // while the host is holding the mute — otherwise the lock is decoration.
    const turningOn = !lynkRef.current.micEnabled;
    if (audioRoomView && turningOn && (!canPublish || lynkRef.current.state !== "live")) return;
    if (
      turningOn &&
      !canSelfUnmute({ locked: hostMuteLocked }, isHostRef.current)
    ) {
      showToast("info", "Muted by host", HOST_MUTE_COPY.blocked);
      return;
    }
    lynkRef.current.setMicEnabled(turningOn);
    if (!turningOn && hostMuteLocked) {
      showToast("info", "Mic stays off", HOST_MUTE_COPY.stayOff);
    }
  }, [audioRoomView, canPublish, hostMuteLocked, showToast]);

  const toggleCamera = useCallback(() => {
    lynkRef.current.setCameraEnabled(!lynkRef.current.cameraEnabled);
  }, []);

  /**
   * Exit to the Lynks list — where every Lynk is — rather than `router.back()`.
   * Back is wherever you happened to come from, which for a deep link or an
   * accepted invite is outside the app entirely.
   */
  const leaveForLynks = useCallback(() => {
    setEject(null);
    setEjectCountdown(null);
    try {
      lynkRef.current.end();
    } catch {
      // The room is already gone; leaving is what matters.
    }
    resetRoomStore();
    endRoomHistory(id);
    router.push(LYNKS_LIST_ROUTE);
  }, [endRoomHistory, id, resetRoomStore, router, setEject, setEjectCountdown]);
  // Ref so the countdown's interval never captures a stale closure.
  const leaveForLynksRef = useRef(leaveForLynks);
  leaveForLynksRef.current = leaveForLynks;

  // The event this room belongs to, if any.
  //
  // A room reached from an event page took the event's title and then said
  // nothing about it — so once you were inside, the room was a video call with
  // a familiar name and no way back to the thing it was for. Read-only: no
  // event just means no chip.
  // A host leaving ends the room for everyone. Without a confirm, the header
  // back arrow was a one-tap room-killer — and there was no share control, so
  // the only way to invite someone was a button that closed the Lynk they
  // were inviting people to. That is the "Lynk closed" report: hosts backed
  // out to DM the link, the room ended behind them, and the link went dead.
  const showEndConfirm = useStore(roomStore, (s) => s.showEndConfirm);
  const lynkEvent = useStore(roomStore, (s) => s.lynkEvent);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void (async () => {
      const found = await eventsApi.getEventByLynkRoom(id);
      if (!cancelled) setLynkEvent(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [id, setLynkEvent]);

  const handToggleInFlight = useRef(false);
  const toggleHand = useCallback(() => {
    if (handToggleInFlight.current) return;
    const nextRaised = !isHandRaised;
    setIsHandRaised(nextRaised);
    const isServerBackedRoom =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isServerBackedRoom) return;
    handToggleInFlight.current = true;
    void (async () => {
      try {
        const res = await sneakyLynkApi.toggleHand(id, nextRaised);
        if (!res.ok) {
          setIsHandRaised(!nextRaised);
          showToast("error", "Hand Update Failed", res.error?.message || "Try again.");
        }
      } catch {
        setIsHandRaised(!nextRaised);
        showToast("error", "Hand Update Failed", "We couldn't update your hand right now.");
      } finally {
        handToggleInFlight.current = false;
      }
    })();
  }, [id, isHandRaised, setIsHandRaised, showToast]);

  const leavingRef = useRef(false);
  const isLeaving = useStore(roomStore, (s) => s.isLeaving);
  const leaveLifetimeRef = useRef({ active: false, epoch: 0 });
  useEffect(() => {
    leaveLifetimeRef.current = { active: true, epoch: leaveLifetimeRef.current.epoch + 1 };
    return () => {
      leaveLifetimeRef.current = { active: false, epoch: leaveLifetimeRef.current.epoch + 1 };
    };
  }, []);
  const rtcRefreshInFlight = useRef(false);
  const refreshConferenceGrant = useCallback(async () => {
    if (!conference || !admission || rtcRefreshInFlight.current || leavingRef.current) return;
    const epoch = leaveLifetimeRef.current.epoch;
    const owner = admission.owner;
    const isCurrent = () => leaveLifetimeRef.current.active && leaveLifetimeRef.current.epoch === epoch &&
      !leavingRef.current && roomMountedRef.current && authenticatedLynkAccount(useAuthStore.getState()) === owner &&
      isPublisherRole(useRoomUIStore.getState().localRole);
    if (!isCurrent()) return;
    rtcRefreshInFlight.current = true;
    return withRoomAdmissionLock(owner, id, async () => {
      if (!isCurrent()) return;
      const result = await sneakyLynkApi.joinRoom(id, joinAnonymous, { isCurrent, mediaTransportVersion: 1 });
      if (!isCurrent()) return;
      const data = result.ok ? result.data : undefined;
      if (!data || data.room.id !== id || data.room.mediaTransport !== "fishjam-webrtc" ||
          data.room.fishjamRoomId !== conference.roomId || data.room.fishjamAppId !== conference.appId ||
          !data.peer.id || !data.token || !isPublisherRole(data.peer.role) || data.user.id !== admission.user.id) {
        showToast("error", audioRoomView ? "Couldn’t reconnect audio" : "Couldn’t reconnect video", "The room did not reconnect. Try again.");
        return;
      }
      updateAdmission(previous => previous?.owner === owner && previous.conference?.peerId === conference.peerId
        ? { ...previous, user: data.user, conference: { ...conference, peerId: data.peer.id, token: data.token } }
        : previous);
    }).catch(() => {
      if (isCurrent()) showToast("error", audioRoomView ? "Couldn’t reconnect audio" : "Couldn’t reconnect video", "Try reconnecting again.");
    }).finally(() => { rtcRefreshInFlight.current = false; });
  }, [admission, audioRoomView, conference, id, joinAnonymous, showToast, updateAdmission]);
  const queueGuestLeave = useCallback(() => {
    const owner = useAuthStore.getState().user?.authId || useAuthStore.getState().user?.id || "";
    if (!owner || owner !== accountKey) return Promise.resolve();
    let ownerUnchanged = true;
    // This observer outlives navigation until the queued departure settles.
    // New mounts share the lane, so an old leave cannot evict their admission.
    const unsubscribe = useAuthStore.subscribe((next, previous) => {
      if (authenticatedLynkAccount(next) !== authenticatedLynkAccount(previous)) ownerUnchanged = false;
    });
    const isOwnerCurrent = () => ownerUnchanged && authenticatedLynkAccount(useAuthStore.getState()) === owner;
    return withRoomAdmissionLock(owner, id, async () => {
      if (isOwnerCurrent()) await sneakyLynkApi.leaveRoom(id, { isCurrent: isOwnerCurrent });
    }).finally(unsubscribe);
  }, [accountKey, id]);
  const doLeave = useCallback(() => {
    if (!leaveLifetimeRef.current.active || leavingRef.current) return;
    const epoch = ++leaveLifetimeRef.current.epoch;
    const isCurrent = () => leaveLifetimeRef.current.active && leaveLifetimeRef.current.epoch === epoch;
    leavingRef.current = true;
    setIsLeaving(true);
    void leaveRoomSafely({
      isCurrent,
      isHost: isHostRef.current,
      endRoom: () => sneakyLynkApi.endRoom(id),
      leaveRoom: queueGuestLeave,
      onFailure: (message) => showToast("error", "Couldn't close Lynk", message),
      exit: () => {
        setAdmission(null);
        try { lynkRef.current.end(); } catch { /* Already stopped. */ }
        resetRoomStore();
        endRoomHistory(id);
        router.push(LYNKS_LIST_ROUTE);
      },
    }).finally(() => { if (isCurrent()) { leavingRef.current = false; setIsLeaving(false); } });
  }, [id, queueGuestLeave, endRoomHistory, resetRoomStore, router, showToast, setAdmission, setIsLeaving]);

  // The leave buttons never end a room silently: a host confirming is a host
  // who meant it. Everyone else still leaves instantly.
  const requestLeave = useCallback(() => {
    if (leavingRef.current) return;
    if (isHostRef.current) {
      setShowEndConfirm(true);
      return;
    }
    doLeave();
  }, [doLeave, setShowEndConfirm]);

  // The system share sheet stays in this room. A copied private link is not
  // an invitation grant, and an abandoned sheet must not copy after leaving.
  const shareInFlightRef = useRef(false);
  const shareContextRef = useRef({ admitted, eject, status: roomSnapshot?.status });
  shareContextRef.current = { admitted, eject, status: roomSnapshot?.status };
  const shareRoom = useCallback(async () => {
    const ownerEpoch = accountEpochRef.current;
    const leaveEpoch = leaveLifetimeRef.current.epoch;
    const isCurrent = () => roomMountedRef.current && !leavingRef.current && leaveLifetimeRef.current.active &&
      leaveLifetimeRef.current.epoch === leaveEpoch && accountEpochRef.current === ownerEpoch &&
      currentAccountKeyRef.current === accountKey && shareContextRef.current.admitted && !shareContextRef.current.eject &&
      shareContextRef.current.status !== "ended";
    if (shareInFlightRef.current || !isCurrent()) return;
    const url = eventSharePath ? `https://dvntapp.live${eventSharePath}` : lynkRoomShareUrl(id);
    if (!url) {
      showToast("info", "This space cannot be shared", "Create a Lynk to invite people into a shared room.");
      return;
    }
    shareInFlightRef.current = true;
    const title = roomSnapshot?.title || paramTitle || getLynkDisplayName();
    const copy = eventSharePath
      ? { text: `Get your ticket for ${title} on DVNT.`, confirmation: "The event link opens its ticket page." }
      : roomShareCopy(title, roomSnapshot?.isPublic);
    try {
      const result = await shareRoomLink({ title, text: copy.text, url, isCurrent,
        share: navigator.share ? data => navigator.share(data) : undefined,
        copy: navigator.clipboard?.writeText ? text => navigator.clipboard.writeText(text) : undefined });
      if (result === "copied") showToast("success", "Lynk link copied", copy.confirmation);
      if (result === "failed") showToast("error", "Couldn't share this Lynk", "Try sharing again from a supported browser.");
    } finally { shareInFlightRef.current = false; }
  }, [accountKey, id, eventSharePath, roomSnapshot?.title, roomSnapshot?.isPublic, paramTitle, showToast]);

  // ── Free-host timer gate: entitlements + start time ───────────────────────
  // Mirrors the native room — a host on the free plan gets a 5-min countdown
  // and a duration-limit paywall; paid hosts have no timer. Only matters once
  // we're connected and know we're the host.
  //
  // Sourced from the canonical resolver (useEntitlements), same as native. This
  // previously read sneaky_subscriptions directly, which sees only the legacy
  // standalone-Sneaky rows: it missed every membership_subscriptions row, so a
  // paid DVNT member hosting on web was treated as free and hit the duration
  // paywall that native correctly hid from them. I3 — one entitlement read path.
  const { entitlements, isLoading: entitlementsLoading } = useEntitlements();
  // Same boolean the legacy check derived (active && plan_id !== "free"):
  // paid membership is separate from the session duration. `null` while unresolved,
  // which is what the legacy-host fallback expects. Server deadlines display
  // for every role regardless of their personal subscription.
  const resolvedIsPaidHost = entitlementsLoading
    ? null
    : entitlements.planKey !== "free";

  useEffect(() => {
    if (phase !== "connected" || !isHostRef.current) return;
    if (timerStartedAt == null) setTimerStartedAt(Date.now());
    if (resolvedIsPaidHost == null || isPaidHost === resolvedIsPaidHost) return;
    setIsPaidHost(resolvedIsPaidHost);
  }, [phase, resolvedIsPaidHost, isPaidHost, timerStartedAt, setIsPaidHost, setTimerStartedAt]);

  // ── Host moderation: authoritative roles, shared target locks ────────────
  const moderationContextRef = useRef({ members, localUserId, admitted, eject });
  moderationContextRef.current = { members, localUserId, admitted, eject };
  const moderationPendingRef = useRef(new Set<string>());
  const moderationPending = useStore(roomStore, (s) => s.moderationPending);
  type ModerationAction = "speaker" | "listener" | "promote" | "demote" | "remove" | "mute" | "unmute" | "muteAll" | "unmuteAll";
  const runModeration = useCallback(async (action: ModerationAction, targetId?: string): Promise<boolean> => {
    const ownerEpoch = accountEpochRef.current;
    const leaveEpoch = leaveLifetimeRef.current.epoch;
    const owner = accountKey;
    const bulk = action === "muteAll" || action === "unmuteAll";
    const lock = bulk ? "*" : targetId!;
    const ownsAction = () => roomMountedRef.current && !leavingRef.current && leaveLifetimeRef.current.active && leaveLifetimeRef.current.epoch === leaveEpoch && accountEpochRef.current === ownerEpoch &&
      (useAuthStore.getState().user?.authId || useAuthStore.getState().user?.id || "") === owner &&
      moderationContextRef.current.admitted && !moderationContextRef.current.eject;
    const allowed = () => {
      if (!ownsAction()) return false;
      const current = moderationContextRef.current;
      const actor = current.members.find(member => member.userId === current.localUserId && member.status === "active");
      if (bulk) return actor?.role === "host";
      const target = current.members.find(member => member.userId === targetId && member.status === "active");
      if (!actor || !target) return false;
      const capabilities = participantModeration(actor.role, actor.userId, target.userId, target.role);
      if (action === "promote") return capabilities.changeRole && target.role !== "co-host";
      if (action === "demote") return capabilities.changeRole && target.role === "co-host";
      if (action === "speaker" || action === "listener") {
        return audioRoomView && capabilities.changeRole &&
          target.role === (action === "speaker" ? "participant" : "speaker");
      }
      return action === "remove" ? capabilities.remove : capabilities.mute;
    };
    if (!allowed() || moderationPendingRef.current.has(lock) || moderationPendingRef.current.has("*") || (bulk && moderationPendingRef.current.size > 0)) return false;
    moderationPendingRef.current.add(lock);
    setModerationPending(new Set(moderationPendingRef.current));
    const options = { isCurrent: allowed };
    try {
      const result = action === "promote" || action === "demote" || action === "speaker" || action === "listener"
        ? await videoApi.changeRole({ roomId: id, targetUserId: targetId!, newRole:
            action === "promote" ? "co-host" : action === "demote" ? "participant" : action }, options)
        : action === "remove" ? await videoApi.kickUser({ roomId: id, targetUserId: targetId! }, options)
        : action === "mute" ? await videoApi.mutePeer({ roomId: id, targetUserId: targetId! }, options)
        : action === "unmute" ? await videoApi.unmutePeer({ roomId: id, targetUserId: targetId! }, options)
        : action === "muteAll" ? await videoApi.muteAll(id, options)
        : await videoApi.unmuteAll(id, options);
      if (!ownsAction()) return false;
      if (!result.ok) {
        showToast("error", "Change not saved", "The room or your permissions may have changed. Try again.");
        return false;
      }
      // No guessed co-host state. The authoritative roster updates the badge
      // and permissions. A failed promotion leaves its raised-hand entry intact.
      if ((action === "promote" || action === "speaker") && targetId) setRaisedHand(targetId, false);
      if (action === "speaker") showToast("success", "Speaker added", "They can unmute when they’re ready.");
      if (action === "listener") showToast("success", "Moved to listeners", "They can still listen to the room.");
      if (action === "muteAll") showToast("success", "Muted everyone", "Participants are muted. They can turn their microphones off at any time.");
      if (action === "unmuteAll") showToast("success", "Host mute lifted", "Guests’ own microphone choices still apply.");
      return true;
    } catch {
      if (ownsAction()) showToast("error", "Change not saved", "Check your connection and try again.");
      return false;
    } finally {
      moderationPendingRef.current.delete(lock);
      if (roomMountedRef.current) setModerationPending(new Set(moderationPendingRef.current));
    }
  }, [accountKey, audioRoomView, id, setRaisedHand, showToast, setModerationPending]);
  const promote = useCallback((userId: string) => runModeration("promote", userId), [runModeration]);
  const allowSpeaker = useCallback((userId: string) => runModeration("speaker", userId), [runModeration]);
  const returnListener = useCallback((userId: string) => runModeration("listener", userId), [runModeration]);
  const demote = useCallback((userId: string) => runModeration("demote", userId), [runModeration]);
  // Removing someone and muting the whole room are confirmed first: one stray
  // tap should not throw a guest out or silence everyone.
  const confirmModeration = useCallback((request: ModerationConfirm) => new Promise<boolean>((resolve) => {
    moderationConfirmResolveRef.current?.(false);
    moderationConfirmResolveRef.current = resolve;
    setModerationConfirm(request);
  }), [setModerationConfirm]);
  const isStageConfirmation = moderationConfirm?.action === "speaker" || moderationConfirm?.action === "listener";
  const settleModerationConfirm = useCallback((confirmed: boolean) => {
    moderationConfirmResolveRef.current?.(confirmed);
    moderationConfirmResolveRef.current = null;
    setModerationConfirm(null);
  }, [setModerationConfirm]);
  useEffect(() => () => settleModerationConfirm(false), [settleModerationConfirm]);
  const requestStageRole = useCallback(async (tile: Tile, action: "speaker" | "listener") => {
    if (!(await confirmModeration({ action, userId: tile.key, name: tile.name }))) return;
    await runModeration(action, tile.key);
  }, [confirmModeration, runModeration]);
  const kick = useCallback(async (userId: string) => {
    const member = moderationContextRef.current.members.find((entry) => entry.userId === userId);
    const name = member ? getSneakyUserLabel(member) : "this person";
    return (await confirmModeration({ action: "remove", userId, name })) ? runModeration("remove", userId) : false;
  }, [confirmModeration, runModeration]);
  // Reporting is open to every role and is confirmed first. It never touches
  // the room channel, so nobody in the Lynk can tell a report was made. The
  // ref is the lock: the dialog stays open and inert until the server answers.
  const reportInFlightRef = useRef(false);
  const openReport = useCallback(() => {
    if (!reportInFlightRef.current) setReportRoomStep("confirm");
  }, [setReportRoomStep]);
  const closeReport = useCallback(() => {
    if (!reportInFlightRef.current) setReportRoomStep("idle");
  }, [setReportRoomStep]);
  const submitReport = useCallback(async () => {
    if (reportInFlightRef.current) return;
    reportInFlightRef.current = true;
    setReportRoomStep("sending");
    try {
      const result = await reportLynkRoom({
        roomId: id,
        roomTitle: roomSnapshot?.title || paramTitle || getLynkDisplayName(),
      });
      const toast = reportRoomToast(result);
      showToast(toast.type, toast.title, toast.message);
    } finally {
      reportInFlightRef.current = false;
      setReportRoomStep("idle");
    }
  }, [id, roomSnapshot?.title, paramTitle, showToast, setReportRoomStep]);
  const muteOne = useCallback((userId: string) => runModeration("mute", userId), [runModeration]);
  const unmuteOne = useCallback((userId: string) => runModeration("unmute", userId), [runModeration]);
  const muteAll = useCallback(async () =>
    (await confirmModeration({ action: "muteAll" })) ? runModeration("muteAll") : false,
  [confirmModeration, runModeration]);
  const unmuteAll = useCallback(() => runModeration("unmuteAll"), [runModeration]);
  const dismissHand = useCallback((userId: string) => {
    if (!isHostRef.current || leavingRef.current || moderationPendingRef.current.has("*") || moderationPendingRef.current.has(userId)) return;
    setRaisedHand(userId, false);
  }, [setRaisedHand]);
  const dismissAllHands = useCallback(() => {
    if (!isHostRef.current || leavingRef.current || moderationPendingRef.current.size > 0) return;
    clearRaisedHands();
    closeHandQueue();
  }, [clearRaisedHands, closeHandQueue]);

  const onUpgrade = useCallback(() => {
    setShowTimeUp(false);
    router.push("/feed/sneaky-lynk/billing");
  }, [router, setShowTimeUp]);

  // ── Voice activity ────────────────────────────────────────────────────────
  // Own mic → RMS + hysteresis, locally. Everyone else's speaking state arrives
  // on the room's Supabase channel, the path both clients already share. See
  // `lib/lynk/speaking-presence.ts`.
  const isSelfSpeaking =
    useSpeakingDetection(lynk.localAudioStream) && isMicOn;
  const remoteSpeaking = useSpeakingPresence({
    roomId: admitted ? id : undefined,
    // Anonymous speakers use the same public peer id as their media path.
    userId: speakingSenderId(currentUser),
    speaking: isSelfSpeaking,
  });
  // Fishjam's server VAD covers remote peers in a conference; the channel
  // signal stays for rooms that still run without one.
  const vadSpeaking = new Set(speakingTileKeys(
    Object.fromEntries((rtcMedia?.speakingPeerIds ?? []).map((peerId) => [peerId, true])),
    members.map((member) => [member.userId, member.rtcPeerId] as const),
  ));
  const speakingByUserId: Record<string, boolean> = {};
  for (const member of members) {
    speakingByUserId[member.userId] = (!audioRoomView || canSpeak(member.role)) &&
      (vadSpeaking.has(member.userId) || !!remoteSpeaking[peerIdForMember(member.userId, member.anonLabel)]);
  }
  // Simulcast layer per remote camera, from the stage's decode list.
  const rtcPeerByUserId = new Map(members.map((member) => [member.userId, member.rtcPeerId] as const));
  const rtcPeerRef = useRef(rtcPeerByUserId);
  rtcPeerRef.current = rtcPeerByUserId;
  const receiveQualities = useStore(roomStore, (s) => s.receiveQualities);
  const onReceivePlan = useCallback((requests: Array<{ id: string; layer: "low" | "medium" | "high" }>) => {
    setReceiveQualities(encodeQualityPlan(requests, (key) => rtcPeerRef.current.get(key)));
  }, [setReceiveQualities]);
  if (localUserId) speakingByUserId[localUserId] = isSelfSpeaking;

  // ── Build tiles: local capture + roster × conference media ────────────────
  // Identity is the Supabase roster; a member's media is found by the Fishjam
  // peer id the server committed to their row (`rtcPeerId`).
  const localRoomMember = members.find((member) => member.userId === localUserId && member.status === "active");
  const presentationAnonymous = Boolean(currentUser.isAnonymous || localRoomMember?.isAnonymous);
  const privateChatMemberId = admitted ? localRoomMember?.roomMemberId : undefined;
  const appearanceMemberId = localRoomMember?.roomMemberId;
  const roomIdentityControl =
    admitted && localRoomMember?.roomAppearanceSupported && appearanceMemberId != null ? (
      <RoomAppearanceDisclosure
        key={JSON.stringify([id, appearanceMemberId])}
        anonymous={presentationAnonymous}
        initialName={localRoomMember.roomNickname}
        initialPreset={localRoomMember.roomAvatarPreset}
        onSave={(nickname, preset) => videoApi.setMyRoomAppearance(id, appearanceMemberId, nickname, preset)}
      />
    ) : undefined;
  const localName = localRoomMember?.roomNickname?.trim() || (presentationAnonymous
    ? "You"
    : authUser?.username || authUser?.name || "You");

  const remoteTiles: Tile[] = members
    .filter((m) => m.status === "active" && m.userId !== localUserId)
    .map((member) => {
      const rtc = conference && member.rtcPeerId && canSpeak(member.role)
        ? rtcMedia?.remote.get(member.rtcPeerId) : undefined;
      return {
        key: member.userId,
        name: getSneakyUserLabel(member),
        avatar: roomDisplayAvatar(member),
        isLocal: false,
        isHost: member.role === "host",
        isCoHost: member.role === "co-host",
        videoStream: rtc?.video ?? null,
        isCameraOn: !!rtc?.video,
        isMicOn: !!rtc?.audio,
        isSpeaking: !!speakingByUserId[member.userId],
        isHandRaised: member.handRaised,
        isPublisher: canSpeak(member.role),
      } satisfies Tile;
    });

  const localTile: Tile = {
    key: "local",
    name: localName,
    avatar: roomDisplayAvatar({ ...localRoomMember, isAnonymous: presentationAnonymous, avatar: authUser?.avatar || undefined }),
    isLocal: true,
    isHost: isHostRef.current,
    isCoHost: localRole === "co-host",
    videoStream: lynk.localStream,
    registerCapturePreview: lynk.registerLocalPresentation,
    // Your own camera shows the moment it opens, even while it is still
    // connecting to the room; the control bar keeps reporting what is sent.
    isCameraOn: isCameraOn || !!lynk.localStream,
    isMicOn,
    isSpeaking: isSelfSpeaking,
  };

  // Who belongs ON the stage: the people who can actually publish. Everyone
  // else is an audience member and belongs in the row underneath.
  //
  // These were the same list, so every remote participant rendered TWICE — a
  // video tile in the grid AND an avatar in "In the room". A Lynk is speakers
  // on a stage with listeners below it; the screen was not saying that.
  const remotePublisherTiles = remoteTiles.filter((t) => t.isPublisher);
  const listenerTiles = remoteTiles.filter((t) => !t.isPublisher);

  // Keep host-first ordering for the stacked focus and paged guest gallery.
  // Roles and local identity stay attached to the same keyed media tiles.
  const stageTiles = [localTile, ...remotePublisherTiles].sort(
    (a, b) => Number(b.isHost) - Number(a.isHost) ||
      Number(b.isCoHost) - Number(a.isCoHost) ||
      a.key.localeCompare(b.key),
  );
  const videoPanelShown = videoPanelKey !== null && stageTiles.some(tile => tile.key === videoPanelKey);
  useEffect(() => {
    if (videoPanelKey !== null && !videoPanelShown) setVideoPanelKey(null);
  }, [videoPanelKey, videoPanelShown, setVideoPanelKey]);
  const roomTitle = roomSnapshot?.title || paramTitle || getLynkDisplayName();
  const participantCount = Math.max(
    stageTiles.length + listenerTiles.length,
    members.filter((m) => m.status === "active").length,
  );

  // Listener grid (TanStack Virtual). For an audio room the remote peers list
  // can grow large; virtualize it. Rendered as a horizontal row of avatars.
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const rowVirtualizer = useVirtualizer({
    count: listenerTiles.length,
    horizontal: true,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 96,
    overscan: 6,
  });

  // ── Phase gates ────────────────────────────────────────────────────────────
  // App-only: the edge function refused a peer token because this is a
  // browser. Terminal on the web rail by design — this is the one place
  // Sneaky Lynk protection is ENFORCED rather than deterred, so there is no
  // retry, no fallback view, and nothing to reveal.
  if (phase === "waiting") {
    const copy = eventWaitingCopy(eventWaiting.status, { ticketIsSeat: eventWaiting.event.ticketIsSeat });
    const leaveLobby = () => { eventWaiting.cancel(); router.push(LYNKS_LIST_ROUTE); };
    return (
      <RoomShell title="Event Lynk" onBack={leaveLobby}>
        <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-5 py-10" data-testid="lynk-waiting-room">
          <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#8A40CF]/15 via-[#10121d] to-[#379ED8]/5 p-6 sm:p-8">
            <p className="mb-7 text-xs font-semibold tracking-[0.18em] text-[#9DEBFF]">{copy.eyebrow}</p>
            <span className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#379ED8]/20 bg-[#379ED8]/10"><Radio size={28} className="text-[#379ED8]" aria-hidden="true" /></span>
            <h2 className="mb-3 break-words text-3xl font-semibold tracking-tight">{copy.title}</h2>
            <p className="text-sm leading-6 text-white/70">{copy.body}</p>
            <p role="status" aria-live="polite" className="my-6 rounded-xl border border-white/10 bg-black/20 px-4 py-4 text-sm text-[#9DEBFF]">{copy.status}</p>
            <p className="text-sm leading-6 text-white/80">{copy.privacy}</p>
            <p className="mt-2 text-xs leading-5 text-white/55">{copy.capacity}</p>
            {eventWaiting.status === "reconnecting" ? <button type="button" onClick={eventWaiting.retry} className="mt-6 min-h-12 w-full rounded-xl bg-[#379ED8] px-4 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Check again</button> : null}
            <button type="button" onClick={leaveLobby} className="mt-4 min-h-12 w-full rounded-xl border border-white/15 bg-white/5 px-6 py-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">Leave lobby</button>
          </div>
        </div>
      </RoomShell>
    );
  }

  if (phase === "app-only") {
    return (
      <RoomShell title={roomTitle} onBack={() => router.push(LYNKS_LIST_ROUTE)}>
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <span className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-[#379ED8]/12 text-[#379ED8]">
            <Smartphone size={36} />
          </span>
          <h2 className="mb-3 text-2xl font-bold">This Lynk is app-only</h2>
          <p className="mb-8 max-w-md text-white/60">
            The host has limited this room to the DVNT app. Open the app to join
            with its additional screen-capture protections. No app can prevent
            someone recording with another device.
          </p>

          <a
            href={lynkRoomAppUrl(id) ?? undefined}
            className="w-full max-w-xs rounded-lg px-6 py-4 text-center font-bold text-black active:scale-95"
            style={{ backgroundColor: ACCENT }}
          >
            Open in the DVNT app
          </a>

          <p className="mt-4 max-w-xs text-xs leading-5 text-white/60">If the app doesn&apos;t open, install DVNT from your device&apos;s app store and reopen this invite.</p>

          <button
            type="button"
            onClick={() => router.push(LYNKS_LIST_ROUTE)}
            className="mt-8 rounded-lg bg-white/8 px-6 py-3 text-sm font-semibold active:scale-95"
          >
            Back to Lynks
          </button>
        </div>
      </RoomShell>
    );
  }

  if (phase === "closed") {
    return (
      <RoomShell title={roomTitle} onBack={() => router.push(LYNKS_LIST_ROUTE)}>
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <span className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-white/8">
            <Radio size={36} className="text-white/40" />
          </span>
          <h2 className="text-2xl font-bold mb-3">{roomUnavailableTitle(closedReason)}</h2>
          <p className="text-white/60 mb-8">{closedReason}</p>
          <button
            type="button"
            onClick={() => router.push(LYNKS_LIST_ROUTE)}
            className="rounded-lg bg-white/8 px-6 py-4 font-semibold active:scale-95"
          >
            Back to Lynks
          </button>
        </div>
      </RoomShell>
    );
  }

  if ((phase === "error" || fullRoomRetry.retrying) && !admitted) {
    const feedback = webJoinFeedback(joinFailure);
    const full = joinFailure?.reason === "room_full";
    const leaveEntry = () => { fullRoomRetry.stop(); router.push(LYNKS_LIST_ROUTE); };
    return (
      <RoomShell title={roomTitle} onBack={leaveEntry}>
        <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-300/20 bg-amber-300/10"><Radio size={28} className="text-amber-200" aria-hidden="true" /></span>
          <h2 className="mb-3 text-2xl font-bold">{feedback.title}</h2>
          <p role="alert" className="mb-6 text-sm leading-6 text-white/70">{feedback.body}</p>
          {full ? <div className="mb-5 w-full rounded-xl border border-white/15 bg-white/5 p-4 text-left">
            <p className="text-sm leading-6 text-white/80">Try automatically while this page stays open. You'll join with your reviewed camera, microphone and identity choices when an attempt succeeds.</p>
            <p className="mt-2 text-xs leading-5 text-white/60">Retries slow to every 30 seconds. This isn't a queue or a reserved seat. Switching tabs stops automatic tries.</p>
            <p role="status" className="mt-3 text-sm text-[#8DEAFF]">{fullRoomRetry.retrying ? (fullRoomRetry.enabled ? "Trying to join…" : "Finishing the current request. Your camera and microphone stay off.") : fullRoomRetry.enabled ? `Next attempt in ${fullRoomRetry.secondsUntilRetry}s` : "Automatic tries are off."}</p>
            <button type="button" onClick={fullRoomRetry.enabled ? fullRoomRetry.stop : fullRoomRetry.start} disabled={!fullRoomRetry.enabled && fullRoomRetry.retrying} className="mt-3 min-h-11 w-full rounded-lg bg-white/10 px-3 text-sm font-semibold disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">{fullRoomRetry.enabled ? "Stop automatic tries" : "Try automatically"}</button>
          </div> : null}
          {!full && fullRoomRetry.retrying ? <p role="status" className="mb-4 text-sm leading-6 text-amber-200">The previous request is still settling. Your camera and microphone stay off. You can return to Lynks now.</p> : null}
          {feedback.retry ? <button type="button" disabled={fullRoomRetry.retrying || (full && fullRoomRetry.cooldownSeconds > 0)} onClick={() => {
            if (full) { void fullRoomRetry.retryNow(); return; }
            if (useRoomUIStore.getState().phase !== "error") return;
            joinFiredRef.current = false;
            joinCompletedRef.current = false;
            setPhase("joining");
            bumpJoinAttempt();
          }} className="min-h-12 w-full rounded-xl bg-[#379ED8] px-6 py-3 font-semibold text-black disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">{fullRoomRetry.retrying ? "Trying again…" : full && fullRoomRetry.cooldownSeconds > 0 ? `Try again in ${fullRoomRetry.cooldownSeconds}s` : "Try again"}</button> : null}
          <button type="button" onClick={leaveEntry} className="mt-3 min-h-11 w-full rounded-xl bg-white/8 px-6 py-3 font-semibold hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">Back to Lynks</button>
        </div>
      </RoomShell>
    );
  }

  const connecting = !admitted && (phase === "joining" || phase === "connecting");

  // A listening guest is drawn with the people listening, not on stage.
  const audioOnStage = canPublish ? stageTiles : stageTiles.filter((t) => !t.isLocal);
  const audioListening = canPublish
    ? listenerTiles
    : [{ ...localTile, isHandRaised }, ...listenerTiles];
  const connectionFeedback = webConnectionFeedback(lynk.state, bannerPhaseFor(session), relaySlow);
  const isHost = isHostRef.current;
  const raisedHandCount = raisedHandOrder.length;
  // The server decides whether this session is limited; the client displays it.
  // Falls back to the entitlement read only when the backend returned no
  // endsAt field at all (pre-deploy), which is the only case the client still
  // has to guess.
  const isHandQueueShown = isHandQueueOpen && isHost;
  const sidePanelOpen = videoPanelShown || isChatOpen || isHandQueueShown || isParticipantsOpen || isDeviceSettingsOpen;
  const showTimer = serverEndsAt != null ||
    (serverEndsAt === undefined && isHost && timerStartedAt != null && isPaidHost === false);

  return (
    <RoomViewport>
    <SecureCaptureBoundary
      enabled={phase === "connected" || phase === "joining" || phase === "connecting"}
      roomId={id}
      sessionId={roomSnapshot?.fishjamRoomId}
      userId={authUser?.id}
      userHandle={boundaryAnonymous ? currentUser.anonLabel ?? "anon" : authUser?.username}
      mode="sneaky-lynk"
      blackoutOnBlur
      blackoutOnVisibilityHidden
      watermark={false}
      logEvents
      onCaptureAttempt={(kind) => captureBroadcast.notifyLocalCapture(kind)}
    >
      <main
        // Observable seam, same idea as `data-tile` / `data-speaking`: the role
        // and the publish capability are what decide whether anyone can see or
        // hear you, and they were previously readable only from React state —
        // so a test could see a silent room but never say WHY it was silent.
        data-room-phase={phase}
        data-lynk-media-transport="fishjam-webrtc"
        data-room-role={localRole ?? "none"}
        data-can-publish={canPublish ? "true" : "false"}
        data-camera-on={isCameraOn ? "true" : "false"}
        data-has-local-stream={lynk.localStream ? "true" : "false"}
        className={`relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#06070d] text-white ${sidePanelOpen ? DOCKED_PANEL_INSET : ""}`}
      >
      <CaptureNotificationBannerWeb />

      <RoomHeader
        title={roomTitle}
        connection={connectionFeedback}
        audioOnly={audioRoomView}
        onRetryMedia={relayUnhealthy && (relaySlow || lynk.state === "error") ? retryMedia : undefined}
        recoveryAction={connectionFeedback.tone === "failed" && admitted && !isLeaving && !eject ? <RoomRejoinAction compact busy={phase === "looking-up"} onRejoin={() => onRejoin(lynkRef.current.cameraEnabled)} /> : undefined}
        anonymous={boundaryAnonymous}
        isHost={isHost}
        participantCount={participantCount}
        raisedHandCount={raisedHandCount}
        event={lynkEvent}
        onBack={requestLeave}
        onShare={shareRoom}
        expandedPanel={!panelsDocked ? undefined : isParticipantsOpen ? "participants" : isHandQueueShown ? "hands" : isDeviceSettingsOpen ? "devices" : null}
        onParticipants={() => isParticipantsOpen ? setParticipantsOpen(false) : showPanel("participants")}
        onDevices={() => isDeviceSettingsOpen ? setDeviceSettingsOpen(false) : showPanel("devices")}
        onHandQueue={() => isHandQueueShown ? closeHandQueue() : showPanel("hands")}
        onMuteAll={muteAll}
        onUnmuteAll={unmuteAll}
        onReport={openReport}
        onEvent={() => lynkEvent && router.push(`/feed/events/${lynkEvent.id}`)}
        timer={showTimer ? <RoomTimer
          startedAt={timerStartedAt ?? undefined}
          endsAt={serverEndsAt}
          compact
          onTimeUp={() => {
            // A paid room or an event reaching its deadline is terminal,
            // not an upsell. Disconnect everyone locally; the server sweep
            // closes the shared Fishjam room even if the host is offline.
            if (!isHost || resolvedIsPaidHost !== false || eventRoom || stageIsEvent) {
              notifyEnded();
              return;
            }
            setShowTimeUp(true);
            lynkRef.current.setCameraEnabled(false);
            lynkRef.current.setMicEnabled(false);
          }}
        /> : null}
      />
      {/* Keep room controls outside the scroll pane so the title and status
          stay reachable without covering the video or moving the dock. */}
      <div data-room-content className="relative isolate z-0 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      <CaptureErrorBanner error={lynk.captureError} audioOnly={audioRoomView} onRetry={lynk.retryCapture} />
      {conference ? <FishjamConference grant={conference} audioOnly={audioRoomView}
        authorizedPeerIds={members.filter(member => member.status === "active" && member.userId !== localUserId && canSpeak(member.role))
          .map(member => member.rtcPeerId).filter(Boolean).sort().join("\n")}
        canPublish={canPublish && !eject && !isLeaving} hostMuteLocked={hostMuteLocked && !isHost}
        cameraDeviceId={cameraDeviceId} microphoneDeviceId={microphoneDeviceId}
        audioOutput={audioOutput} onMedia={onConferenceMedia} refreshGrant={refreshConferenceGrant} receiveQualities={receiveQualities} /> : null}
      {admitted && audioOutputState.message && !isDeviceSettingsOpen ? (
        <div role={audioOutputState.phase === "error" ? "alert" : "status"} className="mx-4 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/15 bg-amber-300/10 px-4 py-3 text-sm text-amber-100" data-audio-output-notice>
          <p className="min-w-0 flex-1 leading-5">{audioOutputState.message}</p>
          <button type="button" onClick={() => showPanel("devices")} className="min-h-11 rounded-lg bg-white/10 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">Audio settings</button>
        </div>
      ) : null}
      {admitted && !rosterReady && (
        <div className="mx-4 mb-3 rounded-xl bg-amber-400/10 px-4 py-3 text-sm text-amber-100" role="status" aria-live="polite" data-testid="lynk-roster-pending">
          <p className="font-semibold">{rosterError ? "Couldn't load participants" : "Connecting participants…"}</p>
          <p className="mt-1">{rosterError
            ? "The participant service is unavailable. We're retrying automatically; other people may not appear yet."
            : "Waiting for the room's participant list so everyone can appear."}</p>
          <p className="mt-1">Your camera and microphone controls remain active below.</p>
        </div>
      )}


      {connecting ? (
        <div className="flex min-h-32 flex-1 flex-col items-center justify-center gap-4">
          <div aria-hidden="true" className="h-8 w-8 rounded-full border-2 border-white/20 border-t-[#379ED8] animate-spin motion-reduce:animate-none" />
          <p role="status" className="font-semibold">Joining your Lynk…</p>
          <p className="max-w-sm px-5 text-center text-sm text-white/60">{audioRoomView ? "Checking who is on stage. Guests join as listeners." : "Checking your place in the room. Camera and microphone controls remain available below."}</p>
        </div>
      ) : audioRoomView ? (
        <AudioRoomStage onStage={audioOnStage} listening={audioListening}
          onRequestStageRole={rosterReady && members.some(member =>
            member.userId === localUserId && member.status === "active" && member.role === "host") ? requestStageRole : undefined}
          pendingRoleChanges={moderationPending} />
      ) : (
        <>
           {/* Host above a single guest or swipeable guest pages. Two people
               stay vertically stacked even on desktop and in landscape. */}
           <section
             data-stage-participants={stageTiles.length}
             className={`relative flex flex-1 flex-col items-center justify-center gap-2 pl-[max(12px,env(safe-area-inset-left))] pr-[max(12px,env(safe-area-inset-right))] py-2 [@media(max-height:500px)_and_(orientation:landscape)]:py-1 ${stageFloorClass(stageTiles.length)}`}
           >
             {rosterReady && participantCount === 1 ? (
               <div role="status" className="flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#111522]/85 px-3 py-2 text-xs text-white/70">
                 <span>Just you here — invite someone to join.</span>
                 <button
                   type="button"
                   onClick={shareRoom}
                   className="min-h-11 rounded-lg bg-[#379ED8]/15 px-3 py-1.5 font-semibold text-[#379ED8] hover:bg-[#379ED8]/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
                 >
                   Share room link
                 </button>
               </div>
             ) : null}
             <RoomStage tiles={stageTiles} selfUserId={localUserId} isEvent={stageIsEvent} hostDefault={stageHostDefault} videoPanelKey={videoPanelShown ? videoPanelKey : null} onVideoPanelChange={key => showPanel("video", key)} onReceivePlan={onReceivePlan} onSeeEveryone={() => showPanel("participants")} />
           </section>

          {/* Listener row — TanStack Virtual (horizontal) */}
          {listenerTiles.length > 0 ? (
            <div className="shrink-0 pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pb-1" data-room-listeners>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-white/40">
                Listeners · {listenerTiles.length}
              </p>
              <div ref={listScrollRef} tabIndex={0} role="region" aria-label="Listeners. Scroll horizontally to see everyone." className="overflow-x-auto rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]" style={{ height: 96 }}>
                <div
                  style={{ width: rowVirtualizer.getTotalSize(), height: "100%", position: "relative" }}
                >
                  {rowVirtualizer.getVirtualItems().map((vItem) => {
                    const t = listenerTiles[vItem.index];
                    return (
                      <div
                        key={t.key}
                        // Mirrors `data-tile` on the stage: the audience is a
                        // distinct place a participant can be, so it has to be
                        // distinguishable from "on stage" by something other
                        // than a human reading avatars.
                        data-listener={t.key}
                        className="absolute top-0 flex flex-col items-center gap-1"
                        style={{ left: vItem.start, width: vItem.size, height: "100%" }}
                      >
                        <SquareAvatar uri={t.avatar} name={t.name} size={56} />
                        <span className="max-w-[80px] truncate text-[10px] text-white/60">
                          {t.name}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}

      </div>

      {/* One renderer. The GPU overlay used to suppress this one whenever it
          reported available, so a canvas that failed to initialise made
          reactions silently invisible. */}
      <div className={`pointer-events-none absolute inset-y-0 left-0 right-0 ${sidePanelOpen ? DOCKED_PANEL_OFFSET : ""}`}>
        <FloatingReactions reactions={reactions} />
      </div>

      {/* Side panels sit before the dock in the document so that, when one is
          docked beside the stage, Tab leaves it straight into the controls. */}
      <SidePanel open={isDeviceSettingsOpen} onClose={() => setDeviceSettingsOpen(false)} title={audioRoomView ? "Audio settings" : "Audio & camera"}>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5" style={{ paddingBottom: "max(20px, env(safe-area-inset-bottom))" }}>
          <DeviceSelectors roomHasVideo={roomHasVideo} refreshKey={`${lynk.cameraActive}:${lynk.microphoneActive}`} />
          <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm">
            <p className="font-semibold">Your microphone</p>
            <p role="status" className="mt-1 text-white/70">{!canPublish ? "You are listening. Raise your hand to speak." : hostMuteLocked ? (lynk.micEnabled ? "Paused by host. Resumes when host lifts mute." : "Muted by host. Your mic is off.") : !lynk.micEnabled ? "Muted" : lynk.microphoneError ? "Unavailable. Check permissions or choose another device." : isMicOn ? "Connected" : "Waiting for microphone access or audio"}</p>
            <div aria-hidden="true" className="mt-3 flex h-4 items-end gap-1">{[0, 1, 2, 3, 4].map(bar => <span key={bar} className={`w-2 rounded-sm ${isSelfSpeaking ? "bg-[#379ED8]" : "bg-white/15"}`} style={{ height: 4 + bar * 3 }} />)}</div>
            <p className="mt-2 text-xs text-white/60">The bars light up when your microphone picks up speech. This isn't a guarantee others can hear you.</p>
          </div>
          <p className="text-xs leading-5 text-white/60">Device changes stay on this device for this room. Muted devices stay muted. Your room identity and anonymity choice are unchanged by device changes.</p>
        </div>
      </SidePanel>

      {/* Chat (side-panel) */}
      <ChatPanel
        roomId={id}
        open={isChatOpen && directChatTarget == null}
        onClose={closeChat}
        onPrivateChat={privateChatMemberId != null ? () => setDirectChatTarget("inbox") : undefined}
        roomIdentityControl={roomIdentityControl}
        comments={comments}
        roomMembers={members}
        onSend={sendChat}
        currentUserId={localUserId}
        loading={chatLoading}
        error={chatError}
        disabled={!admitted}
      />

      {isChatOpen && directChatTarget != null && privateChatMemberId != null ? (
        <PrivateRoomChatPanel
          key={JSON.stringify([id, privateChatMemberId, directChatTarget])}
          target={directChatTarget}
          roomIdentityControl={roomIdentityControl}
          members={members}
          onClose={() => { setDirectChatTarget(null); closeChat(); }}
          onAll={() => setDirectChatTarget(null)}
          onInbox={() => setDirectChatTarget("inbox")}
          onSelect={setDirectChatTarget}
          onRead={(peerId) => videoApi.readPrivateRoomChat(id, privateChatMemberId, peerId)}
          onSend={(peerId, requestId, body) => videoApi.sendPrivateRoomChat(id, privateChatMemberId, peerId, requestId, body)}
        />
      ) : null}

      {/* Hand-queue moderation (host) */}
      <HandQueuePanel
        open={isHandQueueShown}
        onClose={closeHandQueue}
        order={raisedHandOrder}
        externalPending={moderationPending}
        localUserId={localUserId}
        members={members}
        audioOnly={audioRoomView}
        onInviteToSpeak={audioRoomView ? allowSpeaker : promote}
        onLowerHand={dismissHand}
        onLowerAll={dismissAllHands}
      />

      {/* Participants list + moderation */}
      <ParticipantsPanel
        externalPending={moderationPending}
        open={isParticipantsOpen}
        onClose={() => setParticipantsOpen(false)}
        members={members}
        localUserId={localUserId}
        onPromote={promote}
        onDemote={demote}
        onAllowSpeaker={audioRoomView ? allowSpeaker : undefined}
        onReturnListener={audioRoomView ? returnListener : undefined}
        onKick={kick}
        onMute={muteOne}
        onUnmute={unmuteOne}
        onMuteAll={muteAll}
        onDirectChat={privateChatMemberId != null ? (memberId) => {
          showPanel("chat");
          setDirectChatTarget(memberId);
        } : undefined}
        speakingByUserId={speakingByUserId}
      />

      {/* Controls bar */}
      {audioRoomView ? (
        <AudioRoomDock
          state={{
            canPublish,
            isMicOn: lynk.microphoneActive && !lynk.microphoneError,
            micRequested: lynk.micEnabled,
            hostMuteLocked,
            isHandRaised,
            isHost,
            micUnavailable: !!lynk.microphoneError,
            audioConnection: lynk.state === "live" ? "ready" : connectionFeedback.tone === "failed" ? "failed" : "pending",
          }}
          isChatOpen={isChatOpen}
          isLeaving={isLeaving}
          overlayOpen={sidePanelOpen || moderationConfirm !== null || showEndConfirm || showTimeUp}
          onToggleMic={toggleMic}
          onRetryAudio={relayUnhealthy ? retryMedia : undefined}
          onToggleHand={toggleHand}
          onToggleChat={isChatOpen ? closeChat : () => showPanel("chat")}
          onLeave={requestLeave}
          onReact={sendReaction}
        />
      ) : (
      <footer data-room-controls className="relative z-30 flex shrink-0 flex-col items-center gap-1 [@media(max-height:500px)_and_(orientation:landscape)]:flex-row border-t border-white/8 bg-[#090b15]/95 pt-1 sm:gap-2" style={{ paddingBottom: "calc(var(--lynk-safe-bottom, env(safe-area-inset-bottom)) + 8px)", paddingLeft: "max(8px, env(safe-area-inset-left))", paddingRight: "max(8px, env(safe-area-inset-right))" }}>
        <div className="flex w-full items-center justify-center gap-1 min-[360px]:gap-2 sm:gap-4 [@media(max-height:500px)_and_(orientation:landscape)]:w-auto [@media(max-height:500px)_and_(orientation:landscape)]:flex-1">
          <ControlButton
            onClick={toggleMic}
            caption={hostMuteLocked ? (lynk.micEnabled ? "Stay off" : "Locked") : !canPublish || lynk.microphoneError ? "Mic" : isMicOn ? "Mic on" : !lynk.micEnabled ? "Muted" : "Mic"}
            active={isMicOn}
            off={canPublish && !lynk.micEnabled && !hostMuteLocked}
            disabled={!canPublish}
            label={
              hostMuteLocked
                ? (lynk.micEnabled ? "Stay muted after the host lifts mute" : "Muted by host")
                : !canPublish ? "Microphone unavailable in listener mode"
                : lynk.micEnabled ? "Mute" : "Unmute"
            }
          >
            {/* Held muted reads as a state to understand, not a failure, so
                it takes gold #F5C518 rather than signal. Same treatment as
                the native control. */}
            {isMicOn ? (
              <Mic size={24} />
            ) : (
              <MicOff size={24} color={hostMuteLocked ? "#F5C518" : undefined} />
            )}
          </ControlButton>

          {roomHasVideo ? (
            <ControlButton
              onClick={toggleCamera}
              caption={!canPublish || lynk.cameraError ? "Camera" : isCameraOn ? "Cam on" : !lynk.cameraEnabled ? "Cam off" : "Camera"}
              active={isCameraOn}
              off={canPublish && !lynk.cameraEnabled}
              disabled={!canPublish}
              label={!canPublish ? "Camera unavailable in listener mode" : lynk.cameraEnabled ? "Turn camera off" : "Turn camera on"}
            >
              {isCameraOn ? <Video size={24} /> : <VideoOff size={24} />}
            </ControlButton>
          ) : null}

          <ControlButton onClick={toggleHand} caption={isHandRaised ? "Lower" : "Raise"} active={isHandRaised} label={isHandRaised ? "Lower hand" : "Raise hand"}>
            <Hand size={24} color={isHandRaised ? ACCENT : "#fff"} />
          </ControlButton>

          <ControlButton
            onClick={isChatOpen ? closeChat : () => showPanel("chat")}
            active={isChatOpen}
            caption="Chat" label="Chat"
          >
            <MessageCircle size={24} />
          </ControlButton>

          <ReactionsPicker onSend={sendReaction} overlayOpen={sidePanelOpen || showEndConfirm || showTimeUp} />
          <ControlButton onClick={requestLeave} caption={isLeaving ? "Leaving" : "Leave"} danger disabled={isLeaving} label={isLeaving ? "Leaving Lynk" : "Leave Lynk"}>
            <PhoneOff size={24} />
          </ControlButton>
        </div>
        <p role="status" className="max-w-full px-2 text-center text-[11px] leading-4 text-white/60 [@media(max-height:500px)_and_(orientation:landscape)]:max-w-[180px] [@media(max-height:500px)_and_(orientation:landscape)]:text-left">
          {isLeaving ? "Leaving · " : ""}
          {!canPublish ? "Listening · Raise your hand to speak" : hostMuteLocked ? (lynk.micEnabled ? "Mic paused by host · resumes when released" : "Microphone muted by host") : !lynk.micEnabled ? "Microphone muted" : lynk.microphoneError ? "Microphone unavailable" : isMicOn ? "Microphone on" : "Waiting for microphone"}
          {roomHasVideo && canPublish ? ` · ${!lynk.cameraEnabled ? "Camera off" : lynk.cameraError ? "Camera unavailable" : isCameraOn ? "Camera on" : "Waiting for camera"}` : ""}
        </p>
      </footer>
      )}

      {/* Free-host duration-limit paywall */}
      <TimeUpDialog open={showTimeUp} onUpgrade={onUpgrade} onLeave={doLeave} />

      {/* Host exit = end for everyone — confirm instead of a one-tap kill. */}
      <Dialog
        open={showEndConfirm}
        onClose={() => setShowEndConfirm(false)}
        title="End this Lynk?"
        maxWidth={400}
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowEndConfirm(false)}
              className="rounded-xl bg-white/8 px-4 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/15"
            >
              Stay
            </button>
            <button
              type="button"
              onClick={() => {
                setShowEndConfirm(false);
                doLeave();
              }}
              className="rounded-xl bg-[#F43F5E] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#E11D48]"
            >
              End for everyone
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          You&apos;re hosting. Leaving ends the Lynk for everyone, including
          co-hosts. Hosting does not transfer automatically. To invite more
          people without leaving, use Share.
        </p>
      </Dialog>

      <Dialog
        open={moderationConfirm !== null}
        onClose={() => settleModerationConfirm(false)}
        title={moderationConfirm?.action === "remove" ? `Remove ${moderationConfirm.name}?`
          : moderationConfirm?.action === "speaker" ? `Make ${moderationConfirm.name} a speaker?`
          : moderationConfirm?.action === "listener" ? `Move ${moderationConfirm.name} to listeners?`
          : "Mute everyone?"}
        maxWidth={400}
        footer={
          <>
            <button
              type="button"
              onClick={() => settleModerationConfirm(false)}
              className="min-h-11 rounded-xl bg-white/8 px-4 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/15"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => settleModerationConfirm(true)}
              className={`min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold ${isStageConfirmation
                ? "bg-[#9DEBFF] text-[#06212e] hover:bg-[#C3F2FF]"
                : "bg-[#F43F5E] text-white hover:bg-[#E11D48]"}`}
            >
              {moderationConfirm?.action === "remove" ? "Remove"
                : moderationConfirm?.action === "speaker" ? "Make speaker"
                : moderationConfirm?.action === "listener" ? "Move to listeners"
                : "Mute everyone"}
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          {moderationConfirm?.action === "remove"
            ? "They leave this Lynk right away."
            : moderationConfirm?.action === "speaker" ? "They’ll move on stage. Their microphone stays off until they choose to unmute."
            : moderationConfirm?.action === "listener" ? "Their microphone turns off, but they’ll stay in the room."
            : "Every guest is muted until you let them unmute."}
        </p>
      </Dialog>

      <Dialog
        open={reportRoomStep !== "idle"}
        onClose={closeReport}
        title="Report this Lynk?"
        maxWidth={400}
        hideClose
        footer={
          <>
            <button
              type="button"
              onClick={closeReport}
              disabled={reportRoomStep === "sending"}
              className="min-h-11 rounded-xl bg-white/8 px-4 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/15 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitReport}
              disabled={reportRoomStep === "sending"}
              aria-busy={reportRoomStep === "sending"}
              className="min-h-11 rounded-xl bg-[#F43F5E] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#E11D48] disabled:opacity-60"
            >
              {reportRoomStep === "sending" ? "Sending report…" : "Send report"}
            </button>
          </>
        }
      >
        <p className="text-sm text-white/70">
          Our safety team will review this Lynk. The host and the other people
          here are not told about your report.
        </p>
      </Dialog>

      {/* Eject banner (kicked / banned / room ended) */}
      {eject ? (
        <EjectModal
          visible
          kind={eject.kind}
          reason={eject.reason}
          autoLeaveIn={eject.kind === "room_ended" ? ejectCountdown : null}
          onDismiss={leaveForLynks}
        />
      ) : null}
      </main>
    </SecureCaptureBoundary>
    </RoomViewport>
  );
}

// ── Header-only shell for closed/error states ─────────────────────────────────
function RoomShell({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#06070d] text-white">
      <div
        className="flex items-center px-4 py-3 border-b border-white/8"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="h-11 w-11 shrink-0 rounded-xl bg-white/8 flex items-center justify-center hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]"
        >
          <ArrowLeft size={20} color="#fff" />
        </button>
        <span className="flex-1 mx-4 truncate text-center text-[15px] font-semibold">{title}</span>
        <span className="w-11 shrink-0" />
      </div>
      {children}
    </div>
  );
}

// ── Public entry: pre-join gate → the room ───────────────────────────────────
export function SneakyLynkRoomScreen() {
  const router = useRouter();
  const params = useParams();
  const accountKey = useAuthStore((s) => authenticatedLynkAccount(s) ?? "");
  const authSettled = useAuthStore((s) => s._hasHydrated && s.authStatus !== "loading");
  const entryStoreRef = useRef<StoreApi<WebRoomEntryState> | null>(null);
  if (entryStoreRef.current === null) entryStoreRef.current = createWebRoomEntryStore();
  const entryStore = entryStoreRef.current;
  const { bumpAccountGeneration, bumpLookupAttempt, setLookupFailed, setEntryIdentity, setEventDoor } = entryStore.getState();
  const accountGeneration = useStore(entryStore, (s) => s.accountGeneration);
  const entryAccountEpochRef = useRef(0);
  const entryExitedRef = useRef(false);
  const recoveringRef = useRef<{ cameraOn: boolean } | null>(null);
  const joinIntentRef = useRef(0);
  useEffect(() => useAuthStore.subscribe((next, previous) => {
    if (authenticatedLynkAccount(next) === authenticatedLynkAccount(previous)) return;
    entryAccountEpochRef.current += 1;
    joinIntentRef.current += 1;
    bumpAccountGeneration();
  }), [bumpAccountGeneration]);
  useEffect(() => useRoomUIStore.subscribe((next, previous) => {
    if (next.joinAnonymous !== previous.joinAnonymous || next.joinCameraOn !== previous.joinCameraOn ||
      next.joinMicOn !== previous.joinMicOn || next.cameraDeviceId !== previous.cameraDeviceId ||
      next.microphoneDeviceId !== previous.microphoneDeviceId) joinIntentRef.current += 1;
  }), []);
  const search = useSearchParams();
  const id = normalizeLynkRoomId((params as any)?.id) ?? "";
  const paramTitle = search?.get("title") ?? undefined;
  const hasVideoParam = search?.get("hasVideo");
  const isHostParam = search?.get("isHost");

  // Default true unless explicitly "0" (deep-link recipients omit it).
  const isServerRoom = !id.startsWith("space-") && id !== "my-room";
  const isCreator = isHostParam === "1";
  // URL flags cannot start a device. Only the looked-up video room can
  // start a local preview; everyone still reviews their arrival before publishing.
  const shouldGateJoin = isServerRoom;
  const scopeKey = JSON.stringify([id, accountKey, accountGeneration, shouldGateJoin]);
  const previousScopeKey = useRef(scopeKey);
  if (previousScopeKey.current !== scopeKey) {
    previousScopeKey.current = scopeKey;
    entryExitedRef.current = false;
    recoveringRef.current = null;
    joinIntentRef.current += 1;
  }
  const entryScope = useRoomEntryScope(scopeKey);
  const accountEpoch = entryAccountEpochRef.current;
  const isCurrentEntry = useCallback(() => !entryExitedRef.current && entryAccountEpochRef.current === accountEpoch &&
    authenticatedLynkAccount(useAuthStore.getState()) === accountKey && entryScope.isCurrent(),
  [accountKey, accountEpoch, entryScope.isCurrent]);
  const handleBack = useCallback(() => {
    entryExitedRef.current = true;
    recoveringRef.current = null;
    joinIntentRef.current += 1;
    useRoomUIStore.getState().setPhase("looking-up");
    router.push(LYNKS_LIST_ROUTE);
  }, [router]);
  const lookupAttempt = useStore(entryStore, (s) => s.lookupAttempt);
  const lookupFailed = useStore(entryStore, (s) => s.lookupFailed);
  const entryIdentity = useStore(entryStore, (s) => s.entryIdentity);
  const eventDoor = useStore(entryStore, (s) => s.eventDoor);
  const activeDoor = eventDoor?.scope === scopeKey ? eventDoor : null;
  const canLookUpDoor = isEventDoorRoomId(id);

  const phase = useRoomUIStore((s) => s.phase);
  const roomSnapshot = useRoomUIStore((s) => s.roomSnapshot);
  const roomHasVideo = roomSnapshot?.hasVideo ?? (hasVideoParam !== "0");
  const setPhase = useRoomUIStore((s) => s.setPhase);
  const setRoomSnapshot = useRoomUIStore((s) => s.setRoomSnapshot);
  const setClosed = useRoomUIStore((s) => s.setClosed);

  // Look up every server room before media and identity review.
  useEffect(() => {
    // The render-time scope gate prevents a stale connected phase from
    // mounting a new room/account before this parent effect runs.
    useRoomUIStore.getState().reset();
    entryScope.initialize();
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setLookupFailed(false);
    setEntryIdentity({ kind: "choice" });
    setEventDoor(null);
    const cleanup = () => { cancelled = true; clearTimeout(timeout); useRoomUIStore.getState().reset(); };
    if (!authSettled || (!accountKey && !canLookUpDoor)) {
      setPhase("looking-up");
      return cleanup;
    }
    if (!id) {
      setClosed("This Lynk link is incomplete or invalid. Ask the host for a new link.");
      return cleanup;
    }
    if (!shouldGateJoin) {
      setPhase("connecting"); // local rooms have no server admission
      return cleanup;
    }
    setPhase("looking-up");
    timeout = setTimeout(() => {
      if (cancelled || !isCurrentEntry()) return;
      cancelled = true;
      setLookupFailed(true);
    }, 20000);
    (async () => {
      if (canLookUpDoor) {
        // Don't preview, prompt for media, or try to join until we've checked
        // whether this shared room link should open the public ticket page.
        const current = () => !cancelled && isCurrentEntry();
        const door = await eventsApi.getLynkEventDoor(id, accountKey, current).catch(() => null);
        if (!current()) return;
        if (door) {
          setEventDoor({ scope: scopeKey, ...door });
          if (door.needsTicket) {
            clearTimeout(timeout);
            router.replace(door.path);
            return;
          }
        }
      }
      if (!accountKey) { clearTimeout(timeout); return; }
      const [room, identity] = await Promise.all([
        (async () => {
          const normalRoom = await sneakyLynkApi.getRoomById(id, { throwOnError: true });
          if (normalRoom || !canLookUpDoor || cancelled || !isCurrentEntry()) return normalRoom;
          return eventsApi.getLynkEventRoomPreview(id, accountKey, () => !cancelled && isCurrentEntry());
        })(),
        getRoomEntryIdentity(id, { isCurrent: () => !cancelled && isCurrentEntry() }),
      ]);
      if (cancelled || !isCurrentEntry()) return;
      clearTimeout(timeout);
      if (!room) {
        setClosed("This Lynk is unavailable.");
      } else if (getRoomEntryStatus(room) === "ended") {
        setRoomSnapshot(room);
        setClosed("This Lynk has ended and can't be reopened.");
      } else {
        if (cancelled) return;
        setRoomSnapshot(room);
        setEntryIdentity(identity);
        const entry = useRoomUIStore.getState();
        if (identity.kind === "active") entry.setJoinAnonymous(identity.anonymous);
        // New video entries preview locally by default. During explicit
        // recovery retain the camera choice from the room, including off.
        entry.setJoinCameraOn(room.hasVideo === true && (recoveringRef.current?.cameraOn ?? true));
        setPhase("prejoin");
      }
    })().catch(() => {
      if (cancelled || !isCurrentEntry()) return;
      clearTimeout(timeout);
      setLookupFailed(true);
    });
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, shouldGateJoin, authSettled, accountKey, accountGeneration, canLookUpDoor, scopeKey, entryScope.initialize, isCurrentEntry, lookupAttempt]);

  // Verified-only: joining a Lynk needs a verified account. The pre-join
  // screen stays up behind the popup.
  const guardVerified = useVerifiedGate();
  const handleJoin = useCallback(
    (anonymous: boolean, prepareJoin: () => void) => {
      if (!isCurrentEntry() || (!activeDoor && roomSnapshot?.hasVideo === false &&
        (anonymous || (entryIdentity.kind === "active" && entryIdentity.anonymous)))) return;
      const intent = ++joinIntentRef.current;
      guardVerified("sneaky_lynk", () => {
        if (!isCurrentEntry() || joinIntentRef.current !== intent || useRoomUIStore.getState().joinAnonymous !== anonymous) return;
        if (completePreJoin({ anonymous, isCurrent: isCurrentEntry, prepareJoin })) recoveringRef.current = null;
      });
    },
    [activeDoor, entryIdentity, guardVerified, isCurrentEntry, roomSnapshot?.hasVideo],
  );

  const roomTitle = roomSnapshot?.title || paramTitle || getLynkDisplayName();
  // Rejoin after the media connection gives up: the same lookup and pre-join
  // entry as a first visit, so the room is rechecked and media choices reviewed.
  const handleRejoin = useCallback((cameraOn = false) => {
    if (!isCurrentEntry()) return false;
    recoveringRef.current = { cameraOn };
    setLookupFailed(false);
    setPhase("looking-up");
    bumpLookupAttempt();
    return true;
  }, [isCurrentEntry, setPhase, setLookupFailed, bumpLookupAttempt]);

  if (activeDoor?.needsTicket) {
    return <RoomShell title="Event Lynk" onBack={handleBack}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-xl font-semibold">Opening the event’s ticket page</h1>
        <a href={activeDoor.path} className="min-h-12 rounded-xl bg-[#379ED8] px-6 py-3 font-semibold text-black">Get a ticket</a>
      </div>
    </RoomShell>;
  }

  if (!accountKey) {
    return <RoomShell title={getLynkDisplayName()} onBack={handleBack}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-xl font-semibold">{authSettled ? "Sign in to open this Lynk" : "Checking your account"}</h1>
        <p role="status" className="max-w-sm text-sm leading-6 text-white/60">Sneaky Lynk is for signed-in members. Your camera and microphone stay off.</p>
        {authSettled ? <button type="button" onClick={() => router.push(id ? `/auth/login?returnTo=${encodeURIComponent(`/feed/sneaky-lynk/room/${id}`)}` : "/auth/login")}
          className="min-h-12 rounded-xl bg-[#379ED8] px-6 py-3 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Sign in</button> : null}
      </div>
    </RoomShell>;
  }

  if (!entryScope.ready || phase === "looking-up") {
    return (
      <RoomShell title={roomTitle} onBack={handleBack}>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-6 py-10 text-center">
          {!lookupFailed ? <div aria-hidden="true" className="h-8 w-8 rounded-full border-2 border-white/20 border-t-[#379ED8] animate-spin motion-reduce:animate-none" /> : <Radio size={32} className="text-amber-200" aria-hidden="true" />}
          <h1 className="text-xl font-semibold">{lookupFailed ? "Couldn't load this Lynk" : "Getting your Lynk ready"}</h1>
          <p role="status" className="text-sm leading-6 text-white/60">{lookupFailed ? "Check your connection and try again. Your camera and microphone haven't been opened." : "Checking the room before you choose how to join."}</p>
          {lookupFailed ? <button type="button" onClick={() => { setLookupFailed(false); bumpLookupAttempt(); }} className="min-h-12 w-full rounded-xl bg-[#379ED8] px-5 py-3 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Try again</button> : null}
          <button type="button" onClick={handleBack} className="min-h-11 rounded-xl bg-white/8 px-5 py-3 text-sm font-semibold hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#379ED8]">Back to Lynks</button>
        </div>
      </RoomShell>
    );
  }

  if (phase === "closed") {
    return (
      <RoomShell title={roomTitle} onBack={handleBack}>
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <span className="mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-white/8">
            <Radio size={36} className="text-white/40" />
          </span>
          <h2 className="text-2xl font-bold mb-3">{roomUnavailableTitle(useRoomUIStore.getState().closedReason)}</h2>
          <p className="text-white/60 mb-8">{useRoomUIStore.getState().closedReason}</p>
          <button
            type="button"
            onClick={handleBack}
            className="rounded-lg bg-white/8 px-6 py-4 font-semibold active:scale-95"
          >
            Back to Lynks
          </button>
        </div>
      </RoomShell>
    );
  }

  // Gated server rooms wait for the user to tap "Join" before connecting.
  if (shouldGateJoin && phase === "prejoin") {
    return (
      <RoomShell title={roomTitle} onBack={handleBack}>
        {shouldUseAudioRoomView(roomSnapshot?.hasVideo)
          ? <AudioRoomEntry eventRoom={!!activeDoor} roomTitle={roomTitle} identity={entryIdentity} recovering={recoveringRef.current !== null} onJoin={handleJoin}
              onCheckIdentity={() => { setPhase("looking-up"); bumpLookupAttempt(); }} />
          : <PreJoinSetup eventRoom={!!activeDoor} roomTitle={roomTitle} roomHasVideo={roomHasVideo} identity={entryIdentity} recovering={recoveringRef.current !== null} onJoin={handleJoin} />}
      </RoomShell>
    );
  }

  // No provider here: FishjamConference mounts its own once a grant exists.
  return (
    <RoomInner
      key={`${id}:${accountKey}`}
      id={id}
      paramTitle={paramTitle}
      roomHasVideo={roomHasVideo}
      isCreator={isCreator}
      eventRoom={!!activeDoor}
      eventSharePath={activeDoor?.canShare ? activeDoor.path : undefined}
      onRejoin={handleRejoin}
    />
  );
}

export default SneakyLynkRoomScreen;
