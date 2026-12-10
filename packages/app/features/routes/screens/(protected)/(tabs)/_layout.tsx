import { usePathname, useRouter } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { AdaptiveTabsShell } from "@dvnt/app/components/adaptive-rail/AdaptiveTabsShell";
import {
  SpicyToggleFAB,
  supportsNativeTabsBottomAccessory,
} from "@dvnt/app/components/spicy-toggle-fab";
import { useFeedScrollStore } from "@dvnt/app/lib/stores/feed-scroll-store";
import "@dvnt/app/lib/perf/tab-prefetches"; // Register prefetch functions for tab navigation
import { color } from "@dvnt/app/lib/theme";
import { useBadges } from "@dvnt/app/lib/hooks/use-notifications-query";
import { useMenuAttentionCount } from "@dvnt/app/lib/hooks/use-menu-attention-count";
import type { NavDestination } from "@dvnt/app/lib/navigation/registry";

function isHomeTabPathname(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/index" ||
    pathname === "/(protected)/(tabs)" ||
    pathname === "/(protected)/(tabs)/index"
  );
}

function HomeSpicyToggleAccessory() {
  const pathname = usePathname();
  const placement = NativeTabs.BottomAccessory.usePlacement();

  if (!isHomeTabPathname(pathname)) {
    return null;
  }

  return <SpicyToggleFAB accessoryPlacement={placement} />;
}

export default function TabsLayout() {
  const { data: badges } = useBadges();
  const menuAttentionCount = useMenuAttentionCount();
  const triggerScrollToTop = useFeedScrollStore((s) => s.triggerScrollToTop);
  const router = useRouter();

  const onDestinationPress = (entry: NavDestination) => {
    if (entry.id === "home") triggerScrollToTop();
  };

  return (
    <AdaptiveTabsShell
      hasDrawer
      minimizeBehavior="onScrollDown"
      // Dark-only: with no background this wrapper falls through to the system
      // appearance, so on a Light-appearance device it painted WHITE. Invisible
      // on a phone, where the content column fills the screen — but every tab
      // screen caps itself (SCREEN_SHELL: max-w-4xl, self-center), so on a
      // tablet the gutters either side of the column were white panels.
      backgroundColor={color.ink}
      unread={{ activity: badges?.unread }}
      menuAttentionCount={menuAttentionCount}
      onDestinationPress={onDestinationPress}
      onCreate={() => router.push("/(protected)/(tabs)/create")}
      bottomAccessory={
        supportsNativeTabsBottomAccessory() ? <HomeSpicyToggleAccessory /> : undefined
      }
    />
  );
}
