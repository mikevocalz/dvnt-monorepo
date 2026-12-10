/**
 * The native navigation rail for tablets and foldables.
 *
 * Driven by the destination registry, not by a navigator's tab-bar props, so
 * it can sit BESIDE the navigator as a sibling: showing or hiding it on
 * rotation or fold never remounts a tab, its stack or its scroll position.
 *
 * PLATFORM BEHAVIOR:
 * - The parent row is forced LTR, so this column is on the physical right in
 *   RTL too. `paddingRight` here is therefore a physical edge.
 * - Android and iOS render the same React Native views; there is no native
 *   rail host behind this.
 *
 * NOT in this component (honest scope):
 * - Labels beside icons on extra-large windows. The placement policy reports
 *   `expanded`; this rail always renders the collapsed, label-under-icon form.
 * - It is mounted by the tab layouts, so it is visible on the tab screens.
 *   A screen pushed over the tabs covers it, as it covers the tab bar.
 *
 * Geometry comes from `railEdges`, the same values `railLayout` is tested on.
 */
import { Pressable, ScrollView, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  BookOpen,
  Calendar,
  Gamepad2,
  Heart,
  Home,
  Menu,
  MessageCircle,
  Plus,
  Search,
  User,
  type LucideIcon,
} from "lucide-react-native";
import { UnreadBadge } from "@dvnt/app/components/unread-badge";
import { drawerTheme } from "@dvnt/app/features/navigation/drawer-theme";
import { unreadAccessibilityLabel } from "@dvnt/app/lib/badges/unread-badge";
import type {
  NavDestination,
  NavDestinationId,
  NavLucideIcon,
} from "@dvnt/app/lib/navigation/registry";
import {
  RAIL_BUTTON_SIZE,
  RAIL_ITEM_GAP,
  RAIL_ITEM_HEIGHT,
  railEdges,
} from "@dvnt/app/lib/navigation/rail-layout";
import { menuButtonLabel } from "@dvnt/app/lib/navigation/shell-model";
import { color, gradient, radius } from "@dvnt/app/lib/theme";

const ICONS: Record<NavLucideIcon, LucideIcon> = {
  Home,
  Calendar,
  Plus,
  BookOpen,
  Search,
  Heart,
  MessageCircle,
  Gamepad2,
  User,
};

export interface AdaptiveRailProps {
  /** Selectable destinations, top to bottom. */
  items: readonly NavDestination[];
  selectedId: NavDestinationId | null;
  /** Unread counts by destination id; a missing id shows no badge. */
  badges: Readonly<Partial<Record<NavDestinationId, number>>>;
  onSelect: (entry: NavDestination) => void;
  /** The Create action. Omit to render no Create button. */
  createEntry?: NavDestination;
  onCreate?: () => void;
  /** Opens the drawer. Omit where there is no drawer; the rail then has no Menu. */
  onMenuPress?: () => void;
  /** Items behind Menu waiting on the member; above zero the button shows a dot. */
  menuAttentionCount?: number;
  /** Full width of the column, right safe-area inset included. */
  width: number;
  /** Safe area still to be cleared by the rail itself. */
  insets: { top: number; bottom: number; right: number };
}

function accessibilityLabelFor(entry: NavDestination, unread: number): string {
  return entry.badge === "activity"
    ? unreadAccessibilityLabel("Activity", unread)
    : entry.badge === "messages"
      ? unreadAccessibilityLabel("Messages", unread)
      : entry.label;
}

function RailItem({
  entry,
  selected,
  unread,
  onSelect,
}: {
  entry: NavDestination;
  selected: boolean;
  unread: number;
  onSelect: (entry: NavDestination) => void;
}) {
  const Icon = ICONS[entry.icon.lucide];
  const { row } = drawerTheme;
  return (
    <Pressable
      onPress={() => onSelect(entry)}
      accessibilityRole="tab"
      accessibilityLabel={accessibilityLabelFor(entry, unread)}
      accessibilityState={{ selected }}
      style={({ pressed }) => ({
        alignSelf: "stretch",
        height: RAIL_ITEM_HEIGHT,
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        borderRadius: radius.md,
        backgroundColor: selected
          ? row.activeBackground
          : pressed
            ? row.pressedBackground
            : "transparent",
      })}
    >
      <View>
        <Icon
          size={row.iconSize}
          strokeWidth={selected ? 2.4 : 2}
          color={selected ? row.activeIcon : row.inactiveIcon}
        />
        <UnreadBadge count={unread} />
      </View>
      <Text
        numberOfLines={1}
        // The column is 62pt wide; a label scaled past this clips mid-word.
        maxFontSizeMultiplier={1.3}
        style={{
          fontSize: 11,
          fontWeight: selected ? "700" : "500",
          color: selected ? row.activeLabel : color.textDim,
        }}
      >
        {entry.label}
      </Text>
    </Pressable>
  );
}

export function AdaptiveRail({
  items,
  selectedId,
  badges,
  onSelect,
  createEntry,
  onCreate,
  onMenuPress,
  menuAttentionCount = 0,
  width,
  insets,
}: AdaptiveRailProps) {
  const edges = railEdges(insets);

  return (
    <View
      style={{
        width,
        paddingTop: edges.paddingTop,
        paddingBottom: edges.paddingBottom,
        paddingLeft: 8,
        paddingRight: 8 + insets.right,
        backgroundColor: color.ink,
        borderLeftWidth: 1,
        borderLeftColor: drawerTheme.surface.edge,
      }}
    >
      {createEntry && onCreate ? (
        <Pressable
          onPress={onCreate}
          accessibilityRole="button"
          accessibilityLabel={createEntry.label}
          style={({ pressed }) => ({
            alignSelf: "center",
            width: RAIL_BUTTON_SIZE,
            height: RAIL_BUTTON_SIZE,
            borderRadius: radius.md,
            overflow: "hidden",
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <LinearGradient
            {...gradient.deviantNative}
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <Plus size={24} strokeWidth={2.8} color={color.text} />
          </LinearGradient>
        </Pressable>
      ) : null}

      {/* Bottom-aligned, and scrollable so a short window (a folded cover in
          landscape) keeps every destination reachable instead of squeezing
          the fixed spacing around Menu. */}
      <ScrollView
        style={{ flex: 1, marginTop: RAIL_ITEM_GAP }}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "flex-end",
          gap: RAIL_ITEM_GAP,
        }}
        showsVerticalScrollIndicator={false}
        accessibilityRole="tablist"
      >
        {items.map((entry) => (
          <RailItem
            key={entry.id}
            entry={entry}
            selected={entry.id === selectedId}
            unread={badges[entry.id] ?? 0}
            onSelect={onSelect}
          />
        ))}
      </ScrollView>

      {onMenuPress ? (
        <Pressable
          onPress={onMenuPress}
          accessibilityRole="button"
          accessibilityLabel={menuButtonLabel(menuAttentionCount)}
          accessibilityHint="Opens your tickets, orders, and settings"
          style={({ pressed }) => ({
            alignSelf: "center",
            marginTop: edges.menuGap,
            width: RAIL_BUTTON_SIZE,
            height: RAIL_BUTTON_SIZE,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: radius.md,
            backgroundColor: pressed
              ? drawerTheme.row.pressedBackground
              : color.surface,
          })}
        >
          <Menu size={24} color={color.text} />
          {menuAttentionCount > 0 ? (
            // The header trigger's dot, so the mark means the same thing in both places.
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: color.violet,
                borderWidth: 2,
                borderColor: color.ink,
              }}
            />
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}
