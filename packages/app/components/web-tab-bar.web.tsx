"use client";

/**
 * Web tab bar (shared). Native uses NativeTabs; web renders this. Liquid-glass
 * bar — Home · Events · [+] · Activity · Profile, read from the destination
 * registry — using the shared CenterButton and Solito navigation. The viewport layer uses a real <nav> portalled to
 * body; native never imports this .web file.
 */
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { createStore, useStore } from "zustand";
import { createPortal } from "react-dom";
import { Pressable, Text, View, StyleSheet, useWindowDimensions } from "react-native";
import { useRouter, usePathname } from "solito/navigation";
import {
  BookOpen,
  Calendar,
  Gamepad2,
  Heart,
  Home,
  MessageCircle,
  Plus,
  Search,
  User,
  type LucideIcon,
} from "lucide-react";
import { useFeedScrollStore } from "@dvnt/app/lib/stores/feed-scroll-store";
import {
  entriesFor,
  selectablePaths,
  type NavDestination,
  type NavLucideIcon,
} from "@dvnt/app/lib/navigation/registry";
import { selectedEntryId } from "@dvnt/app/lib/navigation/shell-model";
import { color } from "@dvnt/app/lib/theme";
import { useVisualViewportBottom } from "./use-visual-viewport-bottom.web";
import { routeUsesVisualViewportBottom } from "@dvnt/app/lib/web-chrome";
import { CenterButton } from "./center-button.web";
import { UnreadBadge } from "./unread-badge";
import { useBadges } from "@dvnt/app/lib/hooks/use-notifications-query";
import { unreadAccessibilityLabel } from "@dvnt/app/lib/badges/unread-badge";

// The brand accent, from the theme. This bar and the side rail each carried
// their own hex for it and the two had drifted apart.
const ACTIVE = color.cyan;
const MUTED = "rgba(255,255,255,0.55)";

/** Registry icon names to web icons. Shared with the side rail in app-shell. */
export const WEB_NAV_ICONS: Record<NavLucideIcon, LucideIcon> = {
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

const ENTRIES = entriesFor("web-tab");
const PATHS = selectablePaths(
  ENTRIES.filter((entry) => entry.kind === "destination"),
  "web",
);

function TabItem({ entry, active, activityUnread, onPress }: {
  entry: NavDestination; active: boolean; activityUnread: number; onPress: () => void;
}) {
  const Icon = WEB_NAV_ICONS[entry.icon.lucide];
  const isActivity = entry.badge === "activity";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isActivity ? unreadAccessibilityLabel("Activity", activityUnread) : entry.label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={styles.item}
    >
      <View style={{ position: "relative" }}>
        <Icon size={24} strokeWidth={active ? 2.4 : 2} color={active ? ACTIVE : MUTED} />
        {isActivity && <UnreadBadge count={activityUnread} />}
      </View>
      <Text
        style={{ fontSize: 11, fontWeight: active ? "700" : "500", color: active ? ACTIVE : MUTED }}
      >
        {entry.label}
      </Text>
    </Pressable>
  );
}

export function WebTabBar() {
  const router = useRouter();
  const { data: badges } = useBadges();
  const activityUnread = badges?.unread ?? 0;
  const pathname = usePathname();
  // Deepest match, so a detail page keeps its section lit: an exact compare
  // left /events/42 with no tab selected at all.
  const selectedId = selectedEntryId(pathname ?? "", PATHS);
  // On phones the bar sits flush at the viewport bottom (edge-to-edge, safe-area
  // aware); on larger screens it floats as a centered liquid-glass pill.
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  // Keep SSR and the first client render identical. Portalling only after mount
  // also avoids reading document on the server. The portal keeps fixed chrome
  // outside scrolling, transformed or paint-contained app/layout ancestors.
  const mountStore = useMemo(() => createStore<{ mounted: boolean }>()(() => ({ mounted: false })), []);
  const mounted = useStore(mountStore, (s) => s.mounted);
  useEffect(() => mountStore.setState({ mounted: true }), [mountStore]);
  const viewportRef = useRef<HTMLElement>(null);
  // Event detail also opens keyboard-bearing sheets (checkout/reviews). Keep
  // tracking the visible bottom after they close, not just inside editors.
  // Chat/comment composers retain their separately-tested bottom:0 behavior.
  const useVisibleBottom = routeUsesVisualViewportBottom(pathname ?? "");
  useVisualViewportBottom(viewportRef, mounted && isMobile && useVisibleBottom);

  if (!mounted) return null;

  return createPortal(
    <nav
      ref={viewportRef}
      data-dvnt-tab-bar=""
      style={{ ...viewportStyle, ...(isMobile ? mobileViewportStyle : {}), ...(isMobile && useVisibleBottom ? visualViewportStyle : {}) }}
      aria-label="Primary"
    >
      <View style={[styles.bar, isMobile && styles.barMobile]}>
        {ENTRIES.map((entry) => {
          const href = entry.paths.web;
          if (href === null) return null;
          if (entry.kind === "create") {
            return <CenterButton key={entry.id} Icon={Plus} onPress={() => router.push(href)} />;
          }
          return (
            <TabItem key={entry.id} entry={entry} active={selectedId === entry.id} activityUnread={activityUnread} onPress={() => {
              if (entry.id === "home" && pathname === href) {
                useFeedScrollStore.getState().triggerScrollToTop();
              } else if (pathname !== href) router.push(href);
            }} />
          );
        })}
      </View>
    </nav>,
    document.body,
  );
}

// Do not send the fixed positioning through RN/NativeWind's style interop.
// A body-level DOM element anchors it to the viewport, not a scroll surface.
const viewportStyle: CSSProperties = {
  position: "fixed",
  display: "flex",
  flexDirection: "column",
  left: 0,
  right: 0,
  bottom: 18,
  alignItems: "center",
  zIndex: 1000,
  pointerEvents: "none",
  padding: "0 16px",
};
const visualViewportStyle: CSSProperties = {
  top: "var(--dvnt-visible-bottom, 100dvh)",
  bottom: "auto",
  transform: "translateY(-100%)",
};
const mobileViewportStyle: CSSProperties = {
  bottom: 0,
  padding: 0,
};

// Web-only style props (backdrop-filter, CSS lengths) cast through `any`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const web = (s: Record<string, unknown>) => s as any;

const styles = StyleSheet.create({
  bar: web({
    pointerEvents: "auto",
    width: "100%",
    maxWidth: 460,
    height: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
    paddingHorizontal: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(8,10,18,0.6)",
    boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
    backdropFilter: "saturate(160%) blur(18px)",
    WebkitBackdropFilter: "saturate(160%) blur(18px)",
  }),
  // Mobile: flush to the viewport bottom, edge-to-edge, safe-area aware.
  barMobile: web({
    maxWidth: "100%",
    borderRadius: 20,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    boxShadow: "0 -8px 24px rgba(0,0,0,0.4)",
    backgroundColor: "rgba(8,10,18,0.6)",
    height: "auto",
    minHeight: "calc(58px + env(safe-area-inset-bottom, 0px))",
    paddingTop: 8,
    paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
  }),
  item: {
    flex: 1,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
});
