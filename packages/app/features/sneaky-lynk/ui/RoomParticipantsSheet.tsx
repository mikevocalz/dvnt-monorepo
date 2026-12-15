/**
 * RoomParticipantsSheet
 *
 * Live roster of a Sneaky Lynk room. Custom overlay (not gorhom/bottom-sheet)
 * so it renders above the video room's native stacking context on all devices.
 * Same pattern as StoryViewersSheet: absolute-fill overlay + Pressable backdrop
 * + LegendList inside a bottom-anchored card.
 *
 * Design (DVNT editorial dark):
 *   - Hero counter: large tabular number + "in the room" suffix
 *   - Rounded-square avatars (house style — never circular)
 *   - Role chips (host=cyan fill, co-host/mod=hairline outline)
 *   - Hand-raised accent pink pill when raised
 *   - Mic muted: small red icon badge on the right
 *   - Host moderation: compact icon-only buttons on the right when host
 *   - Stagger-fade entering animation on first 8 rows (50ms stride)
 */

import React, { useCallback, useMemo, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createParticipantsPanelStore, type ParticipantsPanelState } from "../stores/participants-panel-store";
import { Alert, BackHandler, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useRouter } from "expo-router";
import {
  Crown,
  EyeOff,
  Mic,
  MicOff,
  Shield,
  Users,
  UserMinus,
  X,
} from "lucide-react-native";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import { LegendList } from "@dvnt/app/components/list";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import type { VideoParticipant } from "./VideoGrid";
import { getSneakyUserLabel } from "./user-labels";
import {
  isRoomModerator,
  participantModeration,
} from "./moderation-permissions";
import { color as palette } from "../../../lib/theme/tokens";

interface RoomParticipantsSheetProps {
  visible: boolean;
  participants: VideoParticipant[];
  localUserId: string;
  actorRole: string | null | undefined;
  onDismiss: () => void;
  onMute: (userId: string) => void;
  onUnmute: (userId: string) => void;
  onRemove: (userId: string) => void;
  /** Opens the existing role controls without relying on a hidden long press. */
  onManageParticipant?: (participant: VideoParticipant) => void;
}

const ROLE_ORDER: Record<string, number> = {
  host: 0,
  "co-host": 1,
  moderator: 2,
  participant: 3,
  speaker: 4,
  listener: 5,
};

interface RoleMeta {
  label: string;
  icon: (color: string) => React.ReactNode;
  useAccent: boolean;
}

function getRoleMeta(role: string): RoleMeta | null {
  switch (role) {
    case "host":
      return {
        label: "Host",
        icon: (c) => <Crown size={11} color={c} />,
        useAccent: true,
      };
    case "co-host":
      return {
        label: "Co-host",
        icon: (c) => <Shield size={11} color={c} />,
        useAccent: false,
      };
    case "moderator":
      return {
        label: "Mod",
        icon: (c) => <Shield size={11} color={c} />,
        useAccent: false,
      };
    default:
      return null;
  }
}

// ── Participant row ───────────────────────────────────────────────────────────

function ParticipantRow({
  item,
  index,
  localUserId,
  actorRole,
  colors,
  onProfilePress,
  onMute,
  onUnmute,
  onRemove,
  onManageParticipant,
}: {
  item: VideoParticipant;
  index: number;
  localUserId: string;
  actorRole: string | null | undefined;
  colors: ReturnType<typeof useColorScheme>["colors"];
  onProfilePress: (username: string) => void;
  onMute: (userId: string) => void;
  onUnmute: (userId: string) => void;
  onRemove: (userId: string) => void;
  onManageParticipant?: (participant: VideoParticipant) => void;
}) {
  const isSelf = item.id === localUserId;
  const isAnon = item.user.isAnonymous;
  const displayLabel = getSneakyUserLabel(item.user);
  const roleMeta = getRoleMeta(item.role);
  const permissions = participantModeration(
    actorRole,
    localUserId,
    item.id,
    item.role,
  );
  const delay = index < 8 ? index * 50 : 0;

  const avatarEl = isAnon ? (
    <View
      style={[
        styles.avatarAnon,
        {
          backgroundColor: `${colors.mutedForeground}14`,
          borderColor: colors.border,
        },
      ]}
    >
      <EyeOff size={20} color={colors.mutedForeground} />
    </View>
  ) : (
    <Avatar
      uri={item.user.avatar}
      username={item.user.username}
      size={44}
      variant="roundedSquare"
    />
  );

  return (
    <Animated.View
      entering={FadeInDown.delay(delay).duration(200).springify().damping(22)}
    >
      <View style={styles.row}>
        {/* Avatar — tappable if not anon */}
        {isAnon ? (
          <View style={styles.avatarSlot}>{avatarEl}</View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${displayLabel} profile`}
            onPress={() => onProfilePress(item.user.username)}
            hitSlop={6}
            style={({ pressed }) => [
              styles.avatarSlot,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            {avatarEl}
          </Pressable>
        )}

        {/* Name + chips */}
        <View style={styles.info}>
          <Text
            style={[
              styles.username,
              {
                color: colors.foreground,
                fontStyle: isAnon ? "italic" : "normal",
              },
            ]}
            numberOfLines={1}
          >
            {displayLabel}
            {isSelf ? (
              <Text style={{ color: colors.mutedForeground }}>{" (You)"}</Text>
            ) : null}
          </Text>

          {roleMeta || item.isHandRaised ? (
            <View style={styles.chipsRow}>
              {roleMeta ? (
                <View
                  style={[
                    styles.chip,
                    roleMeta.useAccent
                      ? {
                          backgroundColor: colors.primary,
                          borderColor: colors.primary,
                        }
                      : {
                          backgroundColor: `${colors.primary}1f`,
                          borderColor: `${colors.primary}40`,
                        },
                  ]}
                >
                  {roleMeta.icon(
                    roleMeta.useAccent
                      ? colors.primaryForeground
                      : colors.primary,
                  )}
                  <Text
                    style={[
                      styles.chipLabel,
                      {
                        color: roleMeta.useAccent
                          ? colors.primaryForeground
                          : colors.primary,
                      },
                    ]}
                  >
                    {roleMeta.label}
                  </Text>
                </View>
              ) : null}

              {item.isHandRaised ? (
                <View
                  style={[
                    styles.chip,
                    {
                      backgroundColor: `${colors.accent}1f`,
                      borderColor: `${colors.accent}40`,
                    },
                  ]}
                >
                  <Text style={[styles.chipLabel, { color: colors.accent }]}>
                    ✋ Hand up
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Right-side actions: mic status + optional mod buttons */}
        <View style={styles.rightActions}>
          {/* Muted badge — only shown when muted */}
          {!item.isMicOn && !permissions.mute ? (
            <View
              style={[
                styles.micBadge,
                {
                  backgroundColor: `${colors.destructive}1a`,
                  borderColor: `${colors.destructive}40`,
                },
              ]}
            >
              <MicOff size={13} color={colors.destructive} />
            </View>
          ) : null}

          {/* Role-scoped compact moderation buttons */}
          {permissions.mute ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.isMicOn ? "Mute" : "Let unmute"} ${displayLabel}`}
                onPress={() =>
                  item.isMicOn ? onMute(item.id) : onUnmute(item.id)
                }
                hitSlop={8}
                style={({ pressed }) => [
                  styles.modIcon,
                  {
                    backgroundColor: item.isMicOn
                      ? `${colors.destructive}14`
                      : `${colors.primary}14`,
                    borderColor: item.isMicOn
                      ? `${colors.destructive}40`
                      : `${colors.primary}40`,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
              >
                {item.isMicOn ? (
                  <MicOff size={14} color={colors.destructive} />
                ) : (
                  <Mic size={14} color={colors.primary} />
                )}
              </Pressable>

              {permissions.remove ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${displayLabel} from the room`}
                  onPress={() => onRemove(item.id)}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.modIcon,
                    {
                      backgroundColor: `${colors.destructive}14`,
                      borderColor: `${colors.destructive}40`,
                      opacity: pressed ? 0.65 : 1,
                    },
                  ]}
                >
                  <UserMinus size={14} color={colors.destructive} />
                </Pressable>
              ) : null}
            </>
          ) : null}
        </View>
      </View>
      {permissions.changeRole && onManageParticipant ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Co-host options for ${displayLabel}`}
          accessibilityHint="Choose whether to grant or remove co-host moderation controls"
          onPress={() => onManageParticipant(item)}
          style={({ pressed }) => ({ minHeight: 44, marginLeft: 60, marginBottom: 8, paddingHorizontal: 12, borderRadius: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: `${colors.primary}14`, opacity: pressed ? 0.7 : 1 })}
        >
          <Crown size={14} color={colors.primary} />
          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "600" }}>Co-host options</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

// ── Main sheet ────────────────────────────────────────────────────────────────

export function RoomParticipantsSheet({
  visible,
  participants,
  localUserId,
  actorRole,
  onDismiss,
  onMute,
  onUnmute,
  onRemove,
  onManageParticipant,
}: RoomParticipantsSheetProps) {
  const { colors } = useColorScheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const searchStoreRef = useRef<StoreApi<ParticipantsPanelState> | null>(null);
  if (searchStoreRef.current === null) searchStoreRef.current = createParticipantsPanelStore();
  const query = useStore(searchStoreRef.current, (s) => s.search);
  const { setSearch: setQuery } = searchStoreRef.current.getState();
  const latest = useRef({ visible, participants, localUserId, actorRole, onRemove, onManageParticipant });
  latest.current = { visible, participants, localUserId, actorRole, onRemove, onManageParticipant };
  const presentationKey = JSON.stringify([visible, localUserId, actorRole]);
  const presentation = useRef({ key: presentationKey, version: 0 });
  if (presentation.current.key !== presentationKey) {
    presentation.current = { key: presentationKey, version: presentation.current.version + 1 };
  }
  // Stable tokens identify each continuously present role. A departed guest
  // rejoining with the same user ID receives a new token, as does a role change.
  const membershipTokens = useRef(new Map<string, { role: string }>());
  membershipTokens.current = new Map(participants.map((participant): [string, { role: string }] => {
    const previous = membershipTokens.current.get(participant.id);
    return [participant.id, previous?.role === participant.role ? previous : { role: participant.role }];
  }));
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; presentation.current.version += 1; };
  }, []);
  const removeCurrentParticipant = useCallback((userId: string) => {
    const current = latest.current;
    const target = current.participants.find((participant) => participant.id === userId);
    const actor = current.participants.find((participant) => participant.id === current.localUserId);
    if (!mounted.current || !current.visible || current.localUserId !== localUserId || !target || !actor || actor.role !== current.actorRole ||
      !participantModeration(current.actorRole, current.localUserId, userId, target.role).remove) return;
    const version = presentation.current.version;
    const targetToken = membershipTokens.current.get(userId);
    const actorToken = membershipTokens.current.get(localUserId);
    let consumed = false;
    Alert.alert(`Remove ${getSneakyUserLabel(target.user)}?`, "They will be removed from this Lynk.", [
      { text: "Cancel", style: "cancel", onPress: () => { consumed = true; } },
      { text: "Remove", style: "destructive", onPress: () => {
        const latestState = latest.current;
        const latestTarget = latestState.participants.find((participant) => participant.id === userId);
        if (consumed || !mounted.current || !latestState.visible || presentation.current.version !== version ||
          latestState.localUserId !== localUserId || !latestTarget ||
          membershipTokens.current.get(userId) !== targetToken || membershipTokens.current.get(localUserId) !== actorToken ||
          !participantModeration(latestState.actorRole, localUserId, userId, latestTarget.role).remove) return;
        consumed = true;
        latestState.onRemove(userId);
      } },
    ], { cancelable: true, onDismiss: () => { consumed = true; } });
  }, [localUserId]);
  const manageCurrentParticipant = useCallback((participant: VideoParticipant) => {
    const current = latest.current;
    const target = current.participants.find((candidate) => candidate.id === participant.id);
    if (!mounted.current || !current.visible || current.localUserId !== localUserId || !target ||
      !participantModeration(current.actorRole, current.localUserId, target.id, target.role).changeRole) return;
    current.onManageParticipant?.(target);
  }, [localUserId]);
  useEffect(() => {
    if (!visible) { setQuery(""); return; }
    const back = BackHandler.addEventListener("hardwareBackPress", () => { onDismiss(); return true; });
    return () => back.remove();
  }, [visible, onDismiss, setQuery]);

  const sortedParticipants = useMemo(
    () =>
      [...participants].sort((a, b) => {
        const aOrder = ROLE_ORDER[a.role] ?? 99;
        const bOrder = ROLE_ORDER[b.role] ?? 99;
        if (aOrder !== bOrder) return aOrder - bOrder;
        if (!!a.isHandRaised !== !!b.isHandRaised)
          return a.isHandRaised ? -1 : 1;
        if (a.id === localUserId) return -1;
        if (b.id === localUserId) return 1;
        return getSneakyUserLabel(a.user).localeCompare(
          getSneakyUserLabel(b.user),
        );
      }),
    [participants, localUserId],
  );

  const handleProfilePress = useCallback(
    (username: string) => {
      if (!username) return;
      router.push(`/(protected)/profile/${username}` as any);
      onDismiss();
    },
    [onDismiss, router],
  );

  const keyExtractor = useCallback((item: VideoParticipant) => item.id, []);

  const renderItem = useCallback(
    ({ item, index }: { item: VideoParticipant; index: number }) => (
      <ParticipantRow
        item={item}
        index={index}
        localUserId={localUserId}
        actorRole={actorRole}
        colors={colors}
        onProfilePress={handleProfilePress}
        onMute={onMute}
        onUnmute={onUnmute}
        onRemove={removeCurrentParticipant}
        onManageParticipant={onManageParticipant ? manageCurrentParticipant : undefined}
      />
    ),
    [
      colors,
      handleProfilePress,
      actorRole,
      localUserId,
      onMute,
      removeCurrentParticipant,
      manageCurrentParticipant,
      onManageParticipant,
      onUnmute,
    ],
  );

  const filteredParticipants = sortedParticipants.filter((participant) => getSneakyUserLabel(participant.user).toLowerCase().includes(query.trim().toLowerCase()));

  if (!visible) return null;

  return (
    <View style={styles.overlay} pointerEvents="auto" accessibilityViewIsModal onAccessibilityEscape={onDismiss}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onDismiss} />
      <View
        style={[
          styles.sheet,
          { backgroundColor: "#0D1019", borderColor: colors.border, maxHeight: height - insets.top - 16, minHeight: Math.min(340, height * 0.7) },
        ]}
      >
        {/* Hero header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.heroCount,
                { color: colors.primary, fontVariant: ["tabular-nums"] },
              ]}
            >
              {participants.length}
            </Text>
            <View style={styles.heroLabelRow}>
              <Text
                style={[styles.heroLabel, { color: colors.mutedForeground }]}
              >
                {participants.length === 1 ? "person" : "people"} in the room
              </Text>
              {isRoomModerator(actorRole) ? (
                <Text
                  style={[styles.hostHint, { color: colors.mutedForeground }]}
                >
                  · moderation controls available
                </Text>
              ) : null}
            </View>
          </View>
          <Pressable
            onPress={onDismiss}
            accessibilityRole="button"
            accessibilityLabel="Close participants"
            hitSlop={4}
            style={[
              styles.closeBtn,
              {
                backgroundColor: "rgba(0,0,0,0.45)",
                borderColor: colors.border,
              },
            ]}
          >
            <X size={20} color="#C5C7D1" />
          </Pressable>
        </View>

        <TextInput
          accessibilityLabel="Search people in this Lynk"
          placeholder="Find someone in the room"
          placeholderTextColor="#9BA1B2"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          style={{ minHeight: 48, marginHorizontal: 20, marginBottom: 12, paddingHorizontal: 14, color: palette.text, fontSize: 14, borderRadius: 8, borderWidth: 1, borderColor: palette.hairline, backgroundColor: palette.surface }}
        />
        {/* Participant list */}
        {filteredParticipants.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View
              style={[styles.emptyRing, { borderColor: `${colors.primary}66` }]}
            >
              <View
                style={[
                  styles.emptyRingInner,
                  { borderColor: `${colors.accent}55` },
                ]}
              />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
              {query.trim() ? "No matches" : "No one here yet"}
            </Text>
            <Text style={[styles.emptyBody, { color: colors.mutedForeground }]}>
              {query.trim() ? "Try a different name or anonymous label." : "Participants will show up as they join."}
            </Text>
          </View>
        ) : (
          <LegendList
            data={filteredParticipants}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            estimatedItemSize={actorRole === "host" && onManageParticipant ? 116 : 64}
            recycleItems
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingBottom: insets.bottom + 24,
              paddingTop: 4,
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 9999,
    elevation: 9999,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    maxHeight: "78%",
    minHeight: 340,
  },

  // Header
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
  },
  heroCount: {
    fontSize: 40,
    fontWeight: "800",
    letterSpacing: -2,
    lineHeight: 46,
  },
  heroLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 2,
  },
  heroLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  hostHint: {
    fontSize: 11,
    fontWeight: "500",
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },

  // Row
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  avatarSlot: {
    width: 44,
    flexShrink: 0,
  },
  avatarAnon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  info: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    justifyContent: "center",
  },
  username: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 0.1,
  },
  chipsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },

  // Right-side actions
  rightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  micBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  modIcon: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },

  // Empty state
  emptyWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 32,
    paddingBottom: 56,
    gap: 8,
  },
  emptyRing: {
    width: 72,
    height: 72,
    borderRadius: 20,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  emptyRingInner: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 2,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 0.1,
  },
  emptyBody: {
    fontSize: 13,
    fontWeight: "500",
    textAlign: "center",
    paddingHorizontal: 32,
  },
});
