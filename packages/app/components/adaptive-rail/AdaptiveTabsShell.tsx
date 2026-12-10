/**
 * The tab navigator plus whichever primary navigation the device calls for.
 * Shared by the signed-in and signed-out tab layouts so the two cannot drift
 * (the signed-out layout used to lack the tablet handling entirely).
 *
 * PLATFORM BEHAVIOR:
 * - Phone: NativeTabs draws its bar; the glowing Create button is overlaid on
 *   the centre slot.
 * - Tablet / foldable: NativeTabs' bar is hidden (`hidden`, which maps to
 *   react-native-screens' `tabBarHidden`) and the rail is mounted beside it.
 *   That also removes iPadOS's top tab bar, which is why there is no separate
 *   iPad branch any more.
 *
 * WHY THE TREE LOOKS LIKE THIS:
 * - `NativeTabs` is always the first child of the same View, in every
 *   placement. The rail and the Create overlay come and go around it, so a
 *   rotation or a fold changes a prop and a sibling — never the navigator's
 *   position in the tree, which is what would remount every tab.
 * - The outer row is `direction: "ltr"` so the rail is on the physical right
 *   in RTL. The inner column restores the locale's direction for content.
 *
 * STOP-THE-LINE CHECKS (expo-router 57.0.21, build/native-tabs/types.d.ts):
 * - `NativeTabsProps.hidden` — "When set to `true`, hides the tab bar."
 * - `NativeTabTriggerProps.disabled` suppresses only the native tap;
 *   `tabPress` is still emitted (with `isPrevented`) and JS navigation to the
 *   tab still works.
 * - `NativeTabTriggerProps.accessibilityLabel` names the tab bar item.
 */
import type { ReactNode } from "react";
import { I18nManager, Platform, View, type ColorValue } from "react-native";
import { useNavigationContainerRef, usePathname } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { Plus } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CenterButton } from "@dvnt/app/components/center-button";
import { UNREAD_BADGE_COLOR, unreadBadgeText } from "@dvnt/app/lib/badges/unread-badge";
import { railSelection } from "@dvnt/app/lib/navigation/rail-selection";
import {
  createEntryFor,
  destinationsFor,
  entriesFor,
  selectablePaths,
  type NavBadgeKey,
  type NavDestination,
} from "@dvnt/app/lib/navigation/registry";
import { menuButtons, navigationBadges, selectedEntryId } from "@dvnt/app/lib/navigation/shell-model";
import { useShellSurfaces } from "@dvnt/app/lib/navigation/use-shell-surfaces";
import { useDrawerStore } from "@dvnt/app/lib/stores/drawer-store";
import { AdaptiveRail } from "./AdaptiveRail";

const TABS = entriesFor("tab");
const RAIL_ITEMS = destinationsFor("rail");
const RAIL_PATHS = selectablePaths(RAIL_ITEMS, "mobile");
const RAIL_CREATE = createEntryFor("rail");

export interface AdaptiveTabsShellProps {
  /** True where the drawer is mounted above this layout. */
  hasDrawer: boolean;
  minimizeBehavior: "onScrollDown" | "never";
  backgroundColor?: ColorValue;
  /** Unread counts by badge key. */
  unread?: Readonly<Partial<Record<NavBadgeKey, number | null | undefined>>>;
  /**
   * A destination was chosen, from the tab bar or the rail. Runs in addition
   * to the tab switch: scroll-to-top, the sign-in gate.
   */
  onDestinationPress: (entry: NavDestination) => void;
  /** The one Create action, whichever control triggered it. */
  onCreate: () => void;
  /** Rendered inside `NativeTabs.BottomAccessory`. */
  bottomAccessory?: ReactNode;
  /** Items behind Menu waiting on the member; marks the rail's Menu button. */
  menuAttentionCount?: number;
}

export function AdaptiveTabsShell({
  hasDrawer,
  minimizeBehavior,
  backgroundColor,
  unread = {},
  onDestinationPress,
  onCreate,
  bottomAccessory,
  menuAttentionCount = 0,
}: AdaptiveTabsShellProps) {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const navigation = useNavigationContainerRef();
  const openDrawer = useDrawerStore((s) => s.openDrawer);
  const { placement, surfaces, railWidth } = useShellSurfaces({ hasDrawer });
  const badges = navigationBadges(TABS, unread);

  const selectFromRail = (entry: NavDestination) => {
    onDestinationPress(entry);
    if (!entry.tab || !navigation.isReady()) return;
    // Dispatched at the existing tab navigator by key: an href would resolve
    // from the root and can rebuild the tab's nested screens.
    for (const action of railSelection(navigation.getRootState(), entry.tab) ?? []) {
      navigation.dispatch(action);
    }
  };

  return (
    <View
      style={{ flex: 1, flexDirection: "row", direction: "ltr", backgroundColor }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          direction: I18nManager.isRTL ? "rtl" : "ltr",
        }}
      >
        <NativeTabs
          hidden={surfaces.rail}
          minimizeBehavior={minimizeBehavior}
          // Dark-only: the underlying UITabBar / BottomNavigationView follows
          // system appearance unless told otherwise, so it rendered as a light
          // bar with dark labels on a Light-appearance device.
          backgroundColor="#000"
          blurEffect="systemChromeMaterialDark"
          tintColor="#FFFFFF"
          badgeBackgroundColor={UNREAD_BADGE_COLOR}
          badgeTextColor="#FFFFFF"
        >
          {bottomAccessory ? (
            <NativeTabs.BottomAccessory>{bottomAccessory}</NativeTabs.BottomAccessory>
          ) : null}
          {TABS.map((entry) => {
            // The registry test guarantees these for every tab; the guard is
            // what lets the compiler see it.
            if (!entry.tab || !entry.icon.sf || !entry.icon.md) return null;
            const isCreate = entry.kind === "create";
            const badge = unreadBadgeText(badges[entry.id]);
            return (
              <NativeTabs.Trigger
                key={entry.id}
                name={entry.tab}
                // The overlaid Create button is the control. Left selectable,
                // this slot was a second Create that both switched tab AND
                // ran the action; disabled, it can only ever run the action.
                disabled={isCreate}
                accessibilityLabel={isCreate ? entry.label : undefined}
                listeners={{
                  tabPress: () => (isCreate ? onCreate() : onDestinationPress(entry)),
                }}
              >
                <NativeTabs.Trigger.Icon sf={entry.icon.sf} md={entry.icon.md} />
                {/* Create's label is blank: the overlay covers this slot. */}
                <NativeTabs.Trigger.Label>
                  {isCreate ? " " : entry.label}
                </NativeTabs.Trigger.Label>
                {entry.badge ? (
                  <NativeTabs.Trigger.Badge hidden={!badge}>{badge}</NativeTabs.Trigger.Badge>
                ) : null}
              </NativeTabs.Trigger>
            );
          })}
        </NativeTabs>

        {/* The Create button over the centre tab slot. Only with the bar:
            beside a rail it would float over the feed with nothing under it,
            and the rail carries its own Create. */}
        {surfaces.tabBar ? (
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              bottom: Platform.OS === "ios" ? insets.bottom - 2 : 8,
              left: 0,
              right: 0,
              alignItems: "center",
              zIndex: 1000,
            }}
          >
            <View style={{ paddingHorizontal: 26 }}>
              <CenterButton Icon={Plus} onPress={onCreate} accessoryPlacement="inline" />
            </View>
          </View>
        ) : null}
      </View>

      {surfaces.rail ? (
        <AdaptiveRail
          items={RAIL_ITEMS}
          selectedId={selectedEntryId(pathname, RAIL_PATHS)}
          badges={badges}
          onSelect={selectFromRail}
          createEntry={RAIL_CREATE}
          onCreate={onCreate}
          onMenuPress={menuButtons(surfaces).rail ? openDrawer : undefined}
          menuAttentionCount={menuAttentionCount}
          width={railWidth}
          // Top is 0: the stack header above this layout already clears the
          // top safe area. Right is 0 inside a hardware column: the column
          // IS the right inset, and padding by it again would empty the rail.
          insets={{
            top: 0,
            bottom: insets.bottom,
            right: placement.hardwareWidth ? 0 : insets.right,
          }}
        />
      ) : null}
    </View>
  );
}
