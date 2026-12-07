/** Native discovery card. Admission remains authoritative in the room, never this snapshot. */
import { discoveryRoomState, discoveryUnavailableReason } from "../discovery-room-state";
import { discoveryEventEntry, type DiscoveryEventFields } from "../discovery-event-entry";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Video, Users, Globe, Lock, Headphones, ArrowUpRight, Ticket } from "lucide-react-native";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import type { SneakyUser } from "../types";

interface LiveRoomCardProps {
  space: Parameters<typeof discoveryRoomState>[0] & DiscoveryEventFields & {
    id: string;
    title: string;
    topic: string;
    isLive: boolean;
    presenceKnown?: boolean;
    endsAt?: string | null;
    hasVideo: boolean;
    isPublic?: boolean;
    listeners: number;
    maxParticipants?: number;
    host: SneakyUser;
    speakers: SneakyUser[];
    status?: "open" | "ended";
  };
  /** Also called for a card that cannot be joined, so the list can say why. */
  onPress: () => void;
}

export function LiveRoomCard({ space, onPress }: LiveRoomCardProps) {
  const roomState = discoveryRoomState(space);
  const { ended, live, countKnown, label, actionLabel: roomActionLabel } = roomState;
  const unavailable = discoveryUnavailableReason(roomState);
  const eventEntry = discoveryEventEntry(space);
  const actionLabel = eventEntry && roomActionLabel ? eventEntry.actionLabel : roomActionLabel;
  const visibilityLabel = eventEntry?.visibilityLabel ?? (space.isPublic === false ? "Private" : "Public");
  const hostName = space.host.displayName || space.host.username || "Host";
  const countLabel = countKnown ? `${space.listeners} people` : "Participant count unavailable";
  const countText = countKnown ? `${space.listeners.toLocaleString()}${!ended && space.maxParticipants ? ` / ${space.maxParticipants}` : ""} ${ended ? "joined" : "in room"}` : "";
  const metaIconColor = "#9CA3AF";
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={`${space.title}. Hosted by ${hostName}. ${space.hasVideo ? "Video" : "Audio"}. ${actionLabel || label}. ${visibilityLabel}. ${countLabel}.`}
      accessibilityHint={unavailable?.body}
      style={[styles.card, live && styles.liveCard]}
    >
      <View style={styles.header}>
        <View style={[styles.badge, live && styles.liveBadge]}>
          {live && <View style={styles.dot} />}
          <Text style={[styles.badgeText, live && styles.liveText]}>{label}</Text>
        </View>
        <View style={styles.meta}>
          {eventEntry ? (
            <Ticket size={12} color={metaIconColor} />
          ) : space.isPublic === false ? (
            <Lock size={12} color={metaIconColor} />
          ) : (
            <Globe size={12} color={metaIconColor} />
          )}
          <Text style={styles.metaText}>{visibilityLabel}</Text>
        </View>
        <View style={[styles.meta, { marginLeft: "auto" }]}>
          {space.hasVideo ? <Video size={13} color={metaIconColor} /> : <Headphones size={13} color={metaIconColor} />}
          <Text style={styles.metaText}>{space.hasVideo ? "Video" : "Audio"}</Text>
        </View>
      </View>
      <View style={styles.identity}>
        <Avatar uri={space.host.avatar} username={hostName} size={48} />
        <View style={styles.content}>
          <Text style={styles.title} numberOfLines={2}>{space.title || "Untitled Lynk"}</Text>
          <Text style={styles.host} numberOfLines={1}>Hosted by {hostName}</Text>
        </View>
      </View>
      {!ended && !!space.topic && <Text style={styles.topic} numberOfLines={2}>{space.topic}</Text>}
      {(countKnown || actionLabel) && <View style={styles.footer}>
        {countKnown && <View style={styles.meta}>
          <Users size={14} color={metaIconColor} />
          <Text style={styles.metaText}>{countText}</Text>
        </View>}
        {actionLabel && (
          <View style={styles.action}>
            <Text style={styles.join}>{actionLabel}</Text>
            <ArrowUpRight size={15} color="#fff" />
          </View>
        )}
      </View>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#11131A", padding: 16, gap: 16 },
  liveCard: { borderColor: "rgba(252,37,58,0.3)", backgroundColor: "#20151D" },
  header: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  badge: { flexDirection: "row", alignItems: "center", borderRadius: 6, paddingVertical: 4, paddingHorizontal: 8, gap: 6, backgroundColor: "rgba(255,255,255,0.08)" },
  liveBadge: { backgroundColor: "rgba(252,37,58,0.15)" },
  badgeText: { fontSize: 11, fontWeight: "600", color: "#9CA3AF" },
  liveText: { color: "#FF8793" },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#FC253A" },
  meta: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 11, color: "#9CA3AF" },
  identity: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  content: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 20, fontWeight: "700", lineHeight: 25, letterSpacing: -0.4, color: "#fff" },
  topic: { fontSize: 13, lineHeight: 20, color: "#9CA3AF" },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)", paddingTop: 12 },
  host: { fontSize: 12, fontWeight: "600", color: "#E5E7EB", marginBottom: 3 },
  action: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: "rgba(255,255,255,0.1)" },
  join: { fontSize: 12, fontWeight: "600", color: "#fff" },
});
