import { AdaptiveTabsShell } from "@dvnt/app/components/adaptive-rail/AdaptiveTabsShell";
import type { PublicGateReason } from "@dvnt/app/lib/access/public-gates";
import type {
  NavDestination,
  NavDestinationId,
} from "@dvnt/app/lib/navigation/registry";
import { useFeedScrollStore } from "@dvnt/app/lib/stores/feed-scroll-store";
import { usePublicGateStore } from "@dvnt/app/lib/stores/public-gate-store";

/** The sign-in gate each member-only destination opens; the gate returns the visitor there. */
const GATES: Partial<Record<NavDestinationId, PublicGateReason>> = {
  create: "create",
  activity: "activity",
  profile: "profile",
};

export default function PublicTabsLayout() {
  const openGate = usePublicGateStore((s) => s.openGate);

  const onDestinationPress = (entry: NavDestination) => {
    if (entry.id === "home") {
      useFeedScrollStore.getState().triggerScrollToTop();
      return;
    }
    const gate = GATES[entry.id];
    if (gate) openGate(gate);
  };

  return (
    <AdaptiveTabsShell
      // The drawer is mounted by the signed-in stack only.
      hasDrawer={false}
      minimizeBehavior="never"
      onDestinationPress={onDestinationPress}
      onCreate={() => openGate("create")}
    />
  );
}
