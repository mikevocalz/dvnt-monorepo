/**
 * Sneaky Lynk, audio-only preview (native). Presentation only.
 *
 * Mounted by `RoomLayout` in place of `RoomStage`, and inside `ControlsBar`'s
 * `audioDock` slot, only when `useLatchedAudioRoomView` says so: the
 * EXPO_PUBLIC_FF_SNEAKY_LYNK_AUDIO_ROOM_PREVIEW flag is on AND the server's
 * `video_rooms.has_video` is false. Flag off, or any video Lynk, never reaches
 * this file and renders exactly what it rendered before.
 *
 * The session, transport, permissions and handlers all stay in `ServerRoom`.
 * Everything here arrives as props, and every action is a handler the room
 * already had.
 *
 * One thing is load-bearing: `RemoteAudioLayer` plays only remotes whose
 * camera is OFF, because an on-camera remote's audio rides the video player in
 * `VideoTile`. With `RoomStage` swapped out, `OnCameraAudio` plays exactly that
 * other set, so nobody goes silent if they publish video into an audio Lynk.
 * The two sets never overlap, so nobody plays twice.
 *
 * Copy follows docs/04-glossary.md (oneroom brief).
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import {
  EyeOff,
  Flag,
  Hand,
  LogOut,
  MessageCircle,
  Mic,
  MicOff,
  PhoneOff,
  Share2,
  Volume2,
} from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useAudioPlayer, type BroadcastInfo } from "react-native-moq";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import { isPublisherRole } from "../publish-roles";
import {
  AUDIO_ROOM_PREVIEW_FLAG,
  audioDock,
  callOnce,
  orderOnStage,
  peopleCount,
  shouldUseAudioRoomView,
} from "./audio-room";
import { REACTION_EMOJIS } from "./ControlsBar";
import { getSneakyUserLabel } from "./user-labels";
import type { VideoParticipant } from "./VideoGrid";

const ACCENT = "#3FDCFF";
const ROSE = "#FC253A";
/** Text and icons on the rose fill: white on #FC253A fails AA. */
const ON_ROSE = "#06070d";
const GOLD = "#F5C518";
const SURFACE = "#151722";
const MIN_TARGET = 44;

/**
 * The audio-view decision for this mount, made once, on the first render
 * (RoomLayout draws the stage on every render, its first included).
 *
 * `serverHasVideo` is the `video_rooms.has_video` ServerRoom already holds
 * (`roomSnapshot`, seeded from `getRoomById`). Unknown at that first render
 * latches `false` for the whole session, as on web (`audioRoomViewRef` in
 * room.web.tsx), so a mounted view never flips. LocalRoom passes nothing.
 */
export function useLatchedAudioRoomView(serverHasVideo?: boolean): boolean {
  const latched = useRef<boolean | null>(null);
  if (latched.current === null) {
    latched.current = shouldUseAudioRoomView(
      AUDIO_ROOM_PREVIEW_FLAG,
      serverHasVideo,
    );
  }
  return latched.current;
}

// ── Audio for on-camera remotes ─────────────────────────────────────

function CameraPeerAudio({ broadcast }: { broadcast: BroadcastInfo }) {
  const player = useAudioPlayer(broadcast);
  // Same lifecycle as RemoteAudioLayer's ParticipantAudio.
  useEffect(() => {
    player.play();
    return () => player.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broadcast.path]);
  return null;
}

/** The complement of RemoteAudioLayer's set: remotes that ARE on camera. */
function OnCameraAudio({
  participants,
}: {
  participants: readonly VideoParticipant[];
}) {
  const onCamera = useMemo(
    () =>
      participants.filter((p) => !p.isLocal && !!p.broadcast && p.isCameraOn),
    [participants],
  );
  return (
    <>
      {onCamera.map((p) => (
        <CameraPeerAudio key={p.id} broadcast={p.broadcast as BroadcastInfo} />
      ))}
    </>
  );
}

// ── Stage ───────────────────────────────────────────────────────────

type AudioTile = {
  participant: VideoParticipant;
  isHost: boolean;
  isCoHost: boolean;
  isSpeaking: boolean;
};

function roleLabel(tile: AudioTile): string | null {
  return tile.isHost ? "Host" : tile.isCoHost ? "Co-host" : null;
}

/** Glossary rule 9: the thing, then its state. Never announced on change. */
function tileLabel(tile: AudioTile, showMuted: boolean): string {
  return [
    getSneakyUserLabel(tile.participant.user),
    tile.isHost ? "host" : tile.isCoHost ? "co-host" : null,
    tile.isSpeaking ? "speaking" : null,
    showMuted ? "microphone off" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function TileAvatar({
  participant,
  size,
}: {
  participant: VideoParticipant;
  size: number;
}) {
  if (participant.user.isAnonymous) {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: Math.min(Math.round(size * 0.18), 16),
          borderCurve: "continuous",
          backgroundColor: "rgba(255,255,255,0.08)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <EyeOff size={Math.round(size * 0.4)} color="#A8B2C6" />
      </View>
    );
  }
  return (
    <Avatar
      uri={participant.user.avatar}
      username={participant.user.username}
      size={size}
      variant="roundedSquare"
    />
  );
}

function SectionHeading({ label, count }: { label: string; count: number }) {
  return (
    <View
      accessibilityRole="header"
      accessible
      accessibilityLabel={`${label}, ${peopleCount(count)}`}
      style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}
    >
      <Text
        style={{
          color: "rgba(255,255,255,0.55)",
          fontSize: 12,
          fontWeight: "600",
          letterSpacing: 1,
          textTransform: "uppercase",
        }}
      >
        {label}
      </Text>
      <Text style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>
        {peopleCount(count)}
      </Text>
    </View>
  );
}

const OnStageTile = memo(function OnStageTile({
  tile,
  onPress,
}: {
  tile: AudioTile;
  onPress?: (p: VideoParticipant) => void;
}) {
  const { participant, isSpeaking } = tile;
  // Remote `isMicOn` on native means "publishes an audio track", which stays
  // true while muted, so the badge is shown only for your own tile, where it
  // is real. Same rule as the web view.
  const showMuted = participant.isLocal && !participant.isMicOn;
  const role = roleLabel(tile);
  const name = getSneakyUserLabel(participant.user);

  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress ? () => onPress(participant) : undefined}
      accessible
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={tileLabel(tile, showMuted)}
      style={{
        width: 96,
        minHeight: MIN_TARGET,
        alignItems: "center",
        gap: 8,
      }}
    >
      <View
        style={{
          padding: 3,
          borderRadius: 20,
          borderCurve: "continuous",
          borderWidth: 2,
          borderColor: isSpeaking ? ACCENT : "transparent",
        }}
      >
        <TileAvatar participant={participant} size={80} />
        {/* Corner badge: a shape as well as the ring, so speaking does not
            rely on colour alone. Absolute, so it never moves the layout. */}
        {isSpeaking || showMuted ? (
          <View
            style={{
              position: "absolute",
              right: -6,
              bottom: -6,
              width: 28,
              height: 28,
              borderRadius: 8,
              borderCurve: "continuous",
              borderWidth: 2,
              borderColor: "#06070d",
              backgroundColor: SURFACE,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {isSpeaking ? (
              <Volume2 size={14} color={ACCENT} />
            ) : (
              <MicOff size={14} color="rgba(255,255,255,0.85)" />
            )}
          </View>
        ) : null}
      </View>
      <View style={{ width: "100%", alignItems: "center" }}>
        <Text
          numberOfLines={2}
          style={{
            color: "#FFFFFF",
            fontSize: 14,
            fontWeight: "500",
            textAlign: "center",
          }}
        >
          {name}
        </Text>
        {/* Always rendered, so a tile without a role keeps its neighbours'
            height. */}
        <Text
          style={{
            color: "rgba(255,255,255,0.55)",
            fontSize: 12,
            textAlign: "center",
          }}
        >
          {role ?? " "}
        </Text>
      </View>
    </Pressable>
  );
});

const ListeningTile = memo(function ListeningTile({
  tile,
  onPress,
}: {
  tile: AudioTile;
  onPress?: (p: VideoParticipant) => void;
}) {
  const { participant } = tile;
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress ? () => onPress(participant) : undefined}
      accessible
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={tileLabel(tile, false)}
      style={{
        width: 72,
        minHeight: MIN_TARGET,
        alignItems: "center",
        gap: 6,
      }}
    >
      <TileAvatar participant={participant} size={48} />
      <Text
        numberOfLines={1}
        style={{
          width: "100%",
          color: "rgba(255,255,255,0.65)",
          fontSize: 12,
          textAlign: "center",
        }}
      >
        {getSneakyUserLabel(participant.user)}
      </Text>
    </Pressable>
  );
});

/**
 * The people in the Lynk in two sections: on stage (can publish) and
 * listening (everyone else, you included when you can't publish). One
 * ScrollView; the dock stays put below it. Ordered by role only, never by who
 * is talking, so tiles hold still while speakers change.
 */
export function AudioRoomStage({
  participants,
  activeSpeakers,
  isHost,
  hostUserId,
  localRole,
  onParticipantPress,
  header,
}: {
  participants: VideoParticipant[];
  activeSpeakers: Set<string>;
  isHost: boolean;
  hostUserId?: string | null;
  localRole: string;
  onParticipantPress?: (p: VideoParticipant) => void;
  /** The session timer, carried over from RoomStage's `hostOverlay`. */
  header?: ReactNode;
}) {
  const { onStage, listening } = useMemo(() => {
    const stage: AudioTile[] = [];
    const listen: AudioTile[] = [];
    for (const p of participants) {
      const role = p.isLocal ? localRole : p.role;
      const tile: AudioTile = {
        participant: p,
        isHost:
          role === "host" ||
          (!!hostUserId && p.id === hostUserId) ||
          (p.isLocal && isHost),
        // The co-host role is stored as `moderator` in places (glossary).
        isCoHost: role === "co-host" || role === "moderator",
        isSpeaking: activeSpeakers.has(p.id),
      };
      (isPublisherRole(role) ? stage : listen).push(tile);
    }
    return { onStage: orderOnStage(stage), listening: listen };
  }, [participants, activeSpeakers, isHost, hostUserId, localRole]);

  return (
    <View style={{ flex: 1 }}>
      <OnCameraAudio participants={participants} />
      <ScrollView
        accessibilityLabel="People in this Lynk"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: 24,
          gap: 28,
        }}
      >
        {header ? <View style={{ alignSelf: "flex-start" }}>{header}</View> : null}

        <View style={{ gap: 14 }}>
          <SectionHeading label="On stage" count={onStage.length} />
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              columnGap: 12,
              rowGap: 20,
            }}
          >
            {onStage.map((tile) => (
              <OnStageTile
                key={tile.participant.id}
                tile={tile}
                onPress={onParticipantPress}
              />
            ))}
          </View>
        </View>

        {listening.length > 0 ? (
          <View style={{ gap: 14 }}>
            <SectionHeading label="Listening" count={listening.length} />
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                columnGap: 8,
                rowGap: 16,
              }}
            >
              {listening.map((tile) => (
                <ListeningTile
                  key={tile.participant.id}
                  tile={tile}
                  onPress={onParticipantPress}
                />
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

// ── Dock ────────────────────────────────────────────────────────────

function DockButton({
  label,
  icon,
  onPress,
  tone = "neutral",
  pressed,
  style,
}: {
  label: string;
  icon: ReactNode;
  onPress: () => void;
  tone?: "neutral" | "active" | "danger";
  pressed?: boolean;
  style?: object;
}) {
  const backgroundColor =
    tone === "danger"
      ? ROSE
      : tone === "active"
        ? "rgba(63,220,255,0.15)"
        : "rgba(255,255,255,0.12)";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={pressed === undefined ? undefined : { selected: pressed }}
      style={({ pressed: down }) => [
        {
          minHeight: 48,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 14,
          borderCurve: "continuous",
          borderWidth: tone === "active" ? 1 : 0,
          borderColor: "rgba(63,220,255,0.6)",
          backgroundColor,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: down ? 0.8 : 1,
        },
        style,
      ]}
    >
      {icon}
      <Text
        style={{
          color:
            tone === "active" ? ACCENT : tone === "danger" ? ON_ROSE : "#FFFFFF",
          fontSize: 15,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The audio dock, rendered inside ControlsBar's `audioDock` slot so it keeps
 * the bar's position, safe-area padding, chat-sheet hiding and floating
 * reactions. The primary slot is the one control that changes with role: the
 * microphone for people who can publish, the hand for people listening. No
 * camera control. Leave and End for everyone are the only red controls.
 */
export function AudioRoomDock({
  localRole,
  isMuted,
  hostMuteLocked = false,
  isHandRaised,
  onToggleMic,
  onToggleHand,
  onOpenChat,
  onLeave,
  onSendReaction,
  onShare,
  onReport,
}: {
  localRole: string;
  isMuted: boolean;
  hostMuteLocked?: boolean;
  isHandRaised: boolean;
  onToggleMic: () => void;
  onToggleHand: () => void;
  onOpenChat: () => void;
  onLeave: () => void | Promise<void>;
  onSendReaction?: (emoji: string) => void;
  onShare?: () => void;
  onReport?: () => void;
}) {
  const model = audioDock({
    canPublish: isPublisherRole(localRole),
    isMicOn: !isMuted,
    hostMuteLocked,
    isHandRaised,
    isHost: localRole === "host",
  });
  const primary = model.primary;

  // `onLeave` is rebuilt on every ServerRoom render; read it from a ref.
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  // A guest's Leave always navigates away, so one call is the whole job.
  const leaveOnce = useMemo(() => callOnce(() => leaveRef.current()), []);
  // A host's End can fail and keep the Lynk open (handleLeave toasts and
  // returns), so this guard resets when the call settles instead of latching:
  // the host can try again.
  const endInFlight = useRef(false);
  const endGuarded = useCallback(() => {
    if (endInFlight.current) return;
    endInFlight.current = true;
    Promise.resolve(leaveRef.current()).finally(() => {
      endInFlight.current = false;
    });
  }, []);

  const onExit = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    if (!model.exit.confirm) {
      leaveOnce();
      return;
    }
    // Native has no end confirmation today, so this is the only one. Same
    // strings as the web dialog (glossary rule 10).
    Alert.alert("End this Lynk?", "This ends the Lynk for everyone in it.", [
      { text: "Keep going", style: "cancel" },
      { text: "End for everyone", style: "destructive", onPress: endGuarded },
    ]);
  }, [model.exit.confirm, leaveOnce, endGuarded]);

  return (
    <View
      style={{
        borderRadius: 22,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.12)",
        backgroundColor: "rgba(6,7,13,0.94)",
        padding: 10,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: 6,
        }}
      >
        {REACTION_EMOJIS.map((emoji) => (
          <Pressable
            key={emoji}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onSendReaction?.(emoji);
            }}
            accessibilityRole="button"
            accessibilityLabel={`React ${emoji}`}
            style={{
              width: MIN_TARGET,
              height: MIN_TARGET,
              borderRadius: 12,
              borderCurve: "continuous",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(255,255,255,0.06)",
            }}
          >
            <Text style={{ fontSize: 21 }}>{emoji}</Text>
          </Pressable>
        ))}
        {onShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel="Share link"
            style={iconButtonStyle}
          >
            <Share2 size={18} color="#F8FAFC" />
          </Pressable>
        ) : null}
        {onReport ? (
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onReport();
            }}
            accessibilityRole="button"
            accessibilityLabel="Report"
            style={iconButtonStyle}
          >
            <Flag size={18} color="rgba(255,255,255,0.72)" />
          </Pressable>
        ) : null}
      </View>

      <DockButton
        label={primary.label}
        pressed={primary.pressed}
        tone={primary.kind === "hand" && primary.pressed ? "active" : "neutral"}
        onPress={primary.kind === "mic" ? onToggleMic : onToggleHand}
        icon={
          primary.kind === "mic" ? (
            primary.pressed ? (
              <Mic size={20} color="#FFFFFF" />
            ) : (
              // Held muted is a state to understand, not an error: gold, as
              // in the legacy control.
              <MicOff size={20} color={primary.locked ? GOLD : "#FFFFFF"} />
            )
          ) : (
            <Hand size={20} color={primary.pressed ? ACCENT : "#FFFFFF"} />
          )
        }
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        <DockButton
          label="Chat"
          onPress={onOpenChat}
          icon={<MessageCircle size={20} color="#FFFFFF" />}
          style={{ flexGrow: 1, flexBasis: 120 }}
        />
        <DockButton
          label={model.exit.label}
          tone="danger"
          onPress={onExit}
          icon={
            model.exit.confirm ? (
              <PhoneOff size={20} color={ON_ROSE} />
            ) : (
              <LogOut size={20} color={ON_ROSE} />
            )
          }
          style={{ flexGrow: 1, flexBasis: 120 }}
        />
      </View>
    </View>
  );
}

const iconButtonStyle = {
  width: MIN_TARGET,
  height: MIN_TARGET,
  borderRadius: 12,
  borderCurve: "continuous" as const,
  alignItems: "center" as const,
  justifyContent: "center" as const,
  backgroundColor: "rgba(255,255,255,0.06)",
};
