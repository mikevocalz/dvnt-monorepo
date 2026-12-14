/** Native discovery card. Admission remains authoritative in the room, never this snapshot. */
import { discoveryRoomState, discoveryUnavailableReason } from "../discovery-room-state";
import { discoveryEventEntry, type DiscoveryEventFields } from "../discovery-event-entry";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Video, Users, Globe, Lock, Headphones, ArrowUpRight, Ticket } from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { resolveAvatarUrl } from "@dvnt/app/lib/media/resolveAvatarUrl";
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
  lead?: boolean;
  /** Also called for a card that cannot be joined, so the list can say why. */
  onPress: () => void;
}

export function LiveRoomCard({ space, lead = false, onPress }: LiveRoomCardProps) {
  const roomState = discoveryRoomState(space);
  const { ended, live, countKnown, label, actionLabel: roomActionLabel } = roomState;
  const unavailable = discoveryUnavailableReason(roomState);
  const eventEntry = discoveryEventEntry(space);
  const actionLabel = eventEntry && roomActionLabel ? eventEntry.actionLabel : roomActionLabel;
  const visibilityLabel = eventEntry?.visibilityLabel ?? (space.isPublic === false ? "Private" : "Public");
  const hostName = space.host.displayName || space.host.username || "Host";
  const countLabel = countKnown ? `${space.listeners} people` : "Participant count unavailable";
  const countText = countKnown ? `${space.listeners.toLocaleString()}${!ended && space.maxParticipants ? ` / ${space.maxParticipants}` : ""} ${ended ? "joined" : "in room"}` : "";
  const featured = lead && live;
  const portrait = featured ? resolveAvatarUrl(space.host.avatar) : undefined;
  const metaIconColor = "#9CA3AF";
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={`${space.title}. Hosted by ${hostName}. ${space.hasVideo ? "Video" : "Audio"}. ${actionLabel || label}. ${visibilityLabel}.${ended && space.topic ? ` ${space.topic}.` : ""} ${countLabel}.`}
      accessibilityHint={unavailable?.body}
      style={[styles.card, featured && styles.leadCard]}
    >
      {featured && <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.portrait}>
          <Text style={styles.initial}>{hostName.charAt(0).toUpperCase()}</Text>
          {portrait && <Image source={{ uri: portrait }} recyclingKey={portrait} contentFit="cover" contentPosition="center" style={StyleSheet.absoluteFill} />}
        </View>
        <LinearGradient colors={["#21151F", "#21151F", "rgba(33,21,31,0)"]} locations={[0, 0.42, 0.79]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={["rgba(19,15,24,0)", "#130F18"]} locations={[0.58, 1]} style={StyleSheet.absoluteFill} />
      </View>}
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
        <View style={[styles.meta, featured ? styles.formatTag : { marginLeft: "auto" }]}>
          {space.hasVideo ? <Video size={13} color={metaIconColor} /> : <Headphones size={13} color={metaIconColor} />}
          <Text style={styles.metaText}>{space.hasVideo ? "Video" : "Audio"}</Text>
        </View>
      </View>
      <View style={[styles.identity, featured && styles.leadIdentity]}>
        {!featured && <Avatar uri={space.host.avatar} username={hostName} size={48} />}
        <View style={styles.content}>
          <Text style={[styles.title, featured && styles.leadTitle]} numberOfLines={featured ? 3 : 2}>{space.title || "Untitled Lynk"}</Text>
          <Text style={styles.host} numberOfLines={1}>Hosted by {hostName}</Text>
        </View>
      </View>
      {!!space.topic && <Text style={[styles.topic, featured && styles.leadTopic]} numberOfLines={2}>{space.topic}</Text>}
      {(countKnown || actionLabel) && <View style={[styles.footer, featured && styles.leadFooter]}>
        {countKnown && <View style={styles.meta}>
          <Users size={14} color={metaIconColor} />
          <Text style={styles.metaText}>{countText}</Text>
        </View>}
        {actionLabel && (
          <View style={[styles.action, featured && styles.leadAction]}>
            <Text style={styles.join}>{featured && actionLabel === "Join" ? "Join room" : actionLabel}</Text>
            <ArrowUpRight size={15} color="#fff" />
          </View>
        )}
      </View>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#11131A", padding: 16, gap: 16 },
  leadCard: { minHeight: 256, padding: 20, gap: 12, overflow: "hidden", backgroundColor: "#21151F", borderColor: "#703547" },
  portrait: { position: "absolute", right: 0, top: 0, bottom: 0, width: "58%", justifyContent: "center", alignItems: "center", backgroundColor: "#322531" },
  initial: { fontSize: 60, fontWeight: "700", color: "#B7ACB5" },
  formatTag: { backgroundColor: "#19141C", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  leadIdentity: { width: "62%", paddingTop: 24, marginTop: "auto" },
  leadTitle: { fontSize: 32, lineHeight: 36, letterSpacing: -1 },
  leadTopic: { width: "62%", color: "#DDD8DF" },
  leadFooter: { borderTopWidth: 0, paddingTop: 8 },
  leadAction: { minHeight: 44, paddingHorizontal: 20, backgroundColor: "#BF1839" },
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
