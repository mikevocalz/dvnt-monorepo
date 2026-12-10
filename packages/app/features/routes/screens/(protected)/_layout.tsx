import { MapSharingConsent } from "@dvnt/app/features/events/map-sharing-consent";
import { useEffect } from "react";
import { usePathname, useRouter } from "expo-router";
import { View, Text, Pressable, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Settings, X } from "lucide-react-native";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import { TabHeaderLogo, TabHeaderRight } from "@dvnt/app/components/tab-header";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useCreateHeaderStore } from "@dvnt/app/lib/stores/create-header-store";
import { useCallKeepCoordinator } from "@dvnt/app/features/services/callkeep";
import { NotificationListener } from "@dvnt/app/features/services/callkeep/NotificationListener";
import { usePresenceManager } from "@dvnt/app/lib/hooks/use-presence";
import {
  registerForPushNotificationsAsync,
  savePushTokenToBackend,
  saveLiveActivityPushToStartToken,
} from "@dvnt/app/lib/notifications";
import { addLiveActivityPushToStartListener } from "@dvnt/app/features/live-surface";
import {
  registerVoipPushToken,
  saveVoipTokenToBackend,
} from "@dvnt/app/features/services/callkeep/voipPushService";
import { useBootPrefetch } from "@dvnt/app/lib/hooks/use-boot-prefetch";
import { useEventsFeedRealtime } from "@dvnt/app/lib/hooks/use-event-realtime";
import { useAppResume } from "@dvnt/app/lib/hooks/use-app-resume";
import { useCartPaymentRecovery } from "@dvnt/app/lib/hooks/use-cart-payment-recovery";
import { useBootLocation } from "@dvnt/app/lib/hooks/use-boot-location";
import { useEventsLocationStore } from "@dvnt/app/lib/stores/events-location-store";
import { refreshWeather } from "@dvnt/app/features/weatherfx/WeatherDecisionEngine";
import { useWeatherFXStore } from "@dvnt/app/features/weatherfx/WeatherFXStore";
// import { WeatherGPUEngine } from "@dvnt/app/features/weatherfx/WeatherGPUEngine";
import { WeatherReanimatedOverlay } from "@dvnt/app/features/weatherfx/WeatherReanimatedOverlay";
import { IncomingCallOverlay } from "@dvnt/app/features/call/ui/incoming-call-overlay";
// Direct path, not the barrel. The weatherfx barrel re-exports
// WeatherGPUEngine, whose module-scope require("react-native-webgpu")
// runs on import — and this layout wraps every protected screen. The
// component below is commented out, but the barrel still dragged the GPU
// stack (plus five layer modules, each pulling GpuRuntime) into the graph
// on every screen. Metro tree-shaking is off in this repo, so a barrel
// import is a whole-module import.
import { useEventsTabVisibility } from "@dvnt/app/features/weatherfx/hooks/useEventsTabVisibility";
// import { isWebGPUAvailable } from "@dvnt/app/features/gpu/GpuRuntime";
import { useLiveSurface } from "@dvnt/app/features/live-surface";
import { useWatchTicketSync } from "@dvnt/app/features/watch/use-watch-ticket-sync";
import { useWatchBroadcastSync } from "@dvnt/app/features/watch/use-watch-broadcast-sync";
import { useWatchEvents, useWatchCalls } from "@dvnt/app/features/watch/use-watch-events";
import { useWatchDMSync } from "@dvnt/app/features/watch/use-watch-dm-sync";
import { TransitionStack as Stack } from "@dvnt/app/lib/navigation/transition-stack";
import {
  dvntEventTransition,
  dvntPostTransition,
  dvntStoryTransition,
  dvntTicketTransition,
} from "@dvnt/app/lib/navigation/transition-options";
import { useMotionTier } from "@dvnt/app/lib/navigation/use-motion-tier";
import { AppDrawerHost } from "@dvnt/app/features/navigation/app-drawer-host";
import { DrawerTrigger } from "@dvnt/app/components/drawer-trigger";
import { VerifiedOnlyPopup } from "@dvnt/app/components/verified-only-popup";
import { PayoutSetupReminderNative } from "@dvnt/app/components/payout-setup-reminder.native";
import { fetchNewMemberProgress } from "@dvnt/app/lib/profile/new-member-progress";
import { parseIncomingUrl, isLynkRoomLink, deepLinkAccountKey } from "@dvnt/app/lib/deep-linking/link-engine";
import { useDeepLinkStore } from "@dvnt/app/lib/stores/deep-link-store";
import { useMenuAttentionCount } from "@dvnt/app/lib/hooks/use-menu-attention-count";
import { menuButtons } from "@dvnt/app/lib/navigation/shell-model";
import { useShellSurfaces } from "@dvnt/app/lib/navigation/use-shell-surfaces";

const screenTransitionConfig = Platform.select({
  ios: {
    animation: "slide_from_right" as const,
    animationDuration: 250,
    gestureEnabled: true,
    gestureDirection: "horizontal" as const,
  },
  android: {
    animation: "fade_from_bottom" as const,
    animationDuration: 200,
  },
  default: {
    animation: "fade" as const,
    animationDuration: 200,
  },
});

const modalTransitionConfig = {
  presentation: "modal" as const,
  animation: "slide_from_bottom" as const,
  animationDuration: 300,
  gestureEnabled: true,
  gestureDirection: "vertical" as const,
};

const fullScreenModalConfig = {
  presentation: "fullScreenModal" as const,
  animation: "fade" as const,
  animationDuration: 250,
};

/**
 * Fixed content height for the tab header row.
 *
 * The bar used to be sized by its tallest child, and the children differ per
 * tab — Profile's 44pt settings button, Create's Post pill, the icon pair
 * elsewhere — so the header changed height as you moved between tabs and the
 * screen under it jumped. Pinning the row makes the chrome stationary.
 */
const TAB_HEADER_ROW_HEIGHT = 44;

/**
 * How far the header row sits above the safe-area line.
 *
 * `paddingTop: insets.top` parks the mark at the very bottom of the safe area,
 * which on a notched phone leaves a visible gap under the clock. The notch
 * inset (~59pt) is much taller than the status bar text needs, so there is real
 * slack to take back.
 *
 * Only the slack is taken: on a device whose inset IS the status bar (20pt,
 * no notch) the lift resolves to 0 and nothing moves under the clock.
 */
const HEADER_LIFT = 10;
const STATUS_BAR_CLEARANCE = 24;


function headerLift(insetTop: number): number {
  return Math.min(HEADER_LIFT, Math.max(0, insetTop - STATUS_BAR_CLEARANCE));
}

function TabsHeader() {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { colors } = useColorScheme();
  const isProfile =
    pathname === "/profile" || pathname === "/(protected)/(tabs)/profile";
  const isCreate =
    pathname === "/create" || pathname === "/(protected)/(tabs)/create";
  const username = useAuthStore((st) => st.user?.username);
  const router = useRouter();

  // The drawer's dot reflects the one thing in there that is genuinely waiting
  // on the member: a transfer to accept, or issuance that has not landed.
  const attentionCount = useMenuAttentionCount();
  // On a tablet the rail carries Menu (with the same dot); a second trigger
  // here opened the same drawer from two places on one screen.
  const { surfaces } = useShellSurfaces({ hasDrawer: true });
  const menuInHeader = menuButtons(surfaces).header;

  // Create's actions are screen state, so the screen publishes them here and
  // this slot draws them. It used to draw its own bar inside the screen, which
  // put the Create header BELOW the tab bar while every sibling's sat above it.
  const createCanPost = useCreateHeaderStore((s) => s.canPost);
  const createPostLabel = useCreateHeaderStore((s) => s.postLabel);
  const createOnClose = useCreateHeaderStore((s) => s.onClose);
  const createOnPost = useCreateHeaderStore((s) => s.onPost);

  if (isCreate) {
    return (
      <View
        style={{
          backgroundColor: "#000",
          paddingTop: insets.top - headerLift(insets.top),
          paddingHorizontal: 16,
          paddingBottom: 8,
          height:
            insets.top - headerLift(insets.top) + TAB_HEADER_ROW_HEIGHT + 8,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        {/* Equal-weight side slots so the mark is centred on the HEADER, not on
            whatever the controls happen to measure — the Post pill is far wider
            than the close glyph. */}
        <View style={{ flex: 1, alignItems: "flex-start" }}>
          <Pressable
            onPress={() => createOnClose?.()}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={{
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <X size={24} color="#fff" />
          </Pressable>
        </View>

        <TabHeaderLogo />

        <View style={{ flex: 1, alignItems: "flex-end" }}>
          <Pressable
            onPress={() => createOnPost?.()}
            disabled={!createCanPost}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={createPostLabel}
            accessibilityState={{ disabled: !createCanPost }}
            style={{
              paddingHorizontal: 18,
              paddingVertical: 8,
              borderRadius: 20,
              backgroundColor: createCanPost
                ? "#3EA4E5"
                : "rgba(255,255,255,0.08)",
            }}
          >
            <Text
              style={{
                color: createCanPost ? "#fff" : "rgba(255,255,255,0.3)",
                fontSize: 15,
                fontWeight: "700",
              }}
            >
              {createPostLabel}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View
      style={{
        backgroundColor: "#000",
        paddingTop: insets.top - headerLift(insets.top),
        paddingHorizontal: 16,
        paddingBottom: 8,
        height:
          insets.top - headerLift(insets.top) + TAB_HEADER_ROW_HEIGHT + 8,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      {/* Menu then mark. The trigger is visible on every top-level surface —
          a drawer you can only find by guessing at an edge swipe is a drawer
          most people never find. The mark keeps its scroll-to-top behaviour.
          On Profile the mark yields: the username is the title there, and the
          100pt wordmark left it colliding with its own slot. */}
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        }}
      >
        {/* Optical correction, not layout: the wordmark's letterforms sit low
            in their 36pt box (only the V's slash reaches the top), so a
            row-centred icon reads high beside it. 6pt settles the menu on the
            mark's visual line; the old 14pt read as sunken below the row. The
            negative bottom margin cancels the drop in layout so the row
            doesn't grow. */}
        {menuInHeader ? (
          <View style={{ marginTop: 6, marginBottom: -6 }}>
            <DrawerTrigger badge={attentionCount} />
          </View>
        ) : null}
        {isProfile ? null : <TabHeaderLogo />}
      </View>
      {/* Your own profile names itself in the title slot, the same way another
          member's profile does — otherwise the two screens show the same thing
          and only one of them says whose it is. Other tabs have no title: the
          selected tab already says where you are. */}
      {isProfile ? (
        <Text
          numberOfLines={1}
          accessibilityRole="header"
          style={{
            color: colors.foreground,
            fontSize: 17,
            fontWeight: "600",
            flexShrink: 1,
            maxWidth: "55%",
            textAlign: "center",
          }}
        >
          {username ?? ""}
        </Text>
      ) : null}
      <View style={{ flex: 1, alignItems: "flex-end" }}>
      {isProfile ? (
        <Pressable
          onPress={() => router.push("/settings" as any)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          accessibilityHint="Opens the settings screen"
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Settings size={24} color={colors.foreground} />
        </Pressable>
      ) : (
        <TabHeaderRight />
      )}
      </View>
    </View>
  );
}

export default function ProtectedLayout() {
  const { colors } = useColorScheme();
  const motionTier = useMotionTier();
  // Initialize CallKeep native call UI — registers listeners ONCE
  useCallKeepCoordinator();
  // Track current user's online/offline presence
  usePresenceManager();
  // CRITICAL: Prefetch all critical data in parallel on app launch
  useBootPrefetch();
  // Silent background refresh on app resume (throttled 30s)
  useAppResume();
  useCartPaymentRecovery();
  // Silently resolve device location → nearest city on boot (if already permitted)
  useBootLocation();
  // Track Events tab focus → drives WeatherGPUEngine visibility + audio fade
  useEventsTabVisibility();
  // App-wide realtime UPDATE subscription on the events table — patches
  // every list cache in place when ANY event the user has loaded gets
  // edited (by them or by a co-organizer on another device). Mounted at
  // the layout level so feed cards, profile lists, and the events tab
  // all stay fresh without each screen needing its own subscription.
  useEventsFeedRealtime();
  // Mirror the member's tickets onto the Apple Watch (no-op off iOS). Reuses the
  // existing my-tickets poll as the source of truth — see docs/watch-app-fit.md.
  useWatchTicketSync();
  // Mirror host broadcasts onto the watch too (no-op off iOS). Reuses the existing
  // activity feed — no new pipeline. See docs/watch-broadcast-fit.md.
  useWatchBroadcastSync();
  // Conversation previews on the wrist + relay a reply typed there back through
  // the phone's own send path. Opt-in — off until the member turns it on.
  useWatchDMSync();
  useWatchEvents();
  useWatchCalls();

  const user = useAuthStore((s) => s.user);
  const memberAccountKey = useAuthStore((s) => s._hasHydrated && s.isAuthenticated && s.authStatus === "authenticated"
    ? s.user?.authId || s.user?.id : null);
  const memberPath = usePathname();
  const memberRouter = useRouter();
  useEffect(() => {
    const accountKey = memberAccountKey;
    if (!accountKey) return;
    let cancelled = false;
    const unsubscribe = useAuthStore.subscribe(() => {
      if (deepLinkAccountKey() !== accountKey) cancelled = true;
    });
    void fetchNewMemberProgress().then((progress) => {
      if (cancelled || deepLinkAccountKey() !== accountKey || progress.step === "not_required" ||
          progress.step === "complete" || progress.step === "pending_verification") return;
      const path = memberPath.toLowerCase();
      // Ticket buying, identity flow and saved tickets must never be blocked.
      if (path === "/events/my-tickets" ||
          /\/(checkout|payment|tickets?|orders?)(\/|$)/.test(path)) return;
      // Save a room only when this layout actually requires a setup detour.
      // Ordinary room arrival is already complete, so Back can never replay it.
      if (/^\/(?:feed\/)?sneaky-lynk\//.test(memberPath)) {
        const room = parseIncomingUrl(memberPath);
        const linkStore = useDeepLinkStore.getState();
        if (room && isLynkRoomLink(room) &&
            (!linkStore.pendingLink || linkStore.pendingLink.routerPath === room.routerPath)) {
          linkStore.setPendingLink(room, accountKey, true);
        }
      }
      if (progress.step === "photo") {
        if (path !== "/edit-profile" && path !== "/profile/edit") {
          memberRouter.replace("/(protected)/edit-profile" as any);
        }
      } else if (progress.step === "first_post") {
        if (path !== "/create" && !path.includes("/crop-preview") &&
            !path.includes("/camera")) {
          memberRouter.replace("/(protected)/(tabs)/create" as any);
        }
      }
    }).catch(() => {
      // Connectivity is unknown, not completed. Server-side admission still
      // refuses new-member participation until verified progress is saved.
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [memberAccountKey, memberPath, memberRouter]);


  // ── Boot-level weather fetch: prime the store as soon as location is available ──
  const deviceLat = useEventsLocationStore(
    (s) => s.activeCity?.lat ?? s.deviceLat,
  );
  const deviceLng = useEventsLocationStore(
    (s) => s.activeCity?.lng ?? s.deviceLng,
  );

  // DVNT Live Surface — keeps iOS Live Activity + Home/Lock Screen widgets updated
  useLiveSurface({ lat: deviceLat ?? undefined, lng: deviceLng ?? undefined });
  const weatherCode = useWeatherFXStore((s) => s.weatherCode);

  useEffect(() => {
    if (deviceLat != null && deviceLng != null && weatherCode == null) {
      refreshWeather(deviceLat, deviceLng).catch(() => {});
    }
  }, [deviceLat, deviceLng, weatherCode]);

  // ── Register for push notifications on mount ────────────────────────
  // CRITICAL: This enables incoming calls to ring when app is backgrounded/killed
  useEffect(() => {
    if (!user?.id) return;

    const registerPush = async () => {
      try {
        const token = await registerForPushNotificationsAsync();
        if (token) {
          console.log("[ProtectedLayout] Push token registered:", token);
          await savePushTokenToBackend(token, user.id, user.username);
          console.log("[ProtectedLayout] Push token saved to backend");
        }
      } catch (error) {
        console.error("[ProtectedLayout] Push registration failed:", error);
      }
    };

    registerPush();

    // Register for iOS VoIP push tokens (separate from Expo push)
    // This enables the native CallKit UI when app is killed
    const unsubVoip = registerVoipPushToken(async (voipToken) => {
      try {
        await saveVoipTokenToBackend(voipToken, user.id);
        console.log("[ProtectedLayout] VoIP token saved to backend");
      } catch (error) {
        console.error("[ProtectedLayout] VoIP token save failed:", error);
      }
    });

    // Register the iOS Live Activity push-to-start token (expo-widgets) so the
    // server can start a Live Activity remotely while backgrounded.
    const unsubPushToStart = addLiveActivityPushToStartListener(
      (pushToStartToken) => {
        saveLiveActivityPushToStartToken(pushToStartToken).catch((error) => {
          console.error(
            "[ProtectedLayout] Live Activity push-to-start save failed:",
            error,
          );
        });
      },
    );

    return () => {
      unsubVoip();
      unsubPushToStart();
    };
  }, [user?.id, user?.username]);

  return (
    <>
      {/* CRITICAL: NotificationListener handles incoming call push notifications */}
      <NotificationListener />
      {/* The drawer wraps the Stack as a plain controlled component, so the
          Stack's element identity is stable across open/close. Opening the
          menu cannot remount the feed, reset scroll, or interrupt a call. */}
      <AppDrawerHost>
      <Stack
        screenOptions={{
          headerShown: false,
          ...screenTransitionConfig,
          contentStyle: { backgroundColor: "#000" },
        }}
      >
        <Stack.Screen
          name="(tabs)"
          options={{
            animation: "none",
            headerShown: true,
            header: () => <TabsHeader />,
          }}
        />
        <Stack.Screen name="search" />
        <Stack.Screen name="messages" />
        <Stack.Screen name="messages/new" options={modalTransitionConfig} />
        <Stack.Screen
          name="messages/new-group"
          options={modalTransitionConfig}
        />
        <Stack.Screen
          name="post/[id]"
          options={({ route }) =>
            dvntPostTransition(
              String((route.params as any)?.id ?? ""),
              motionTier,
            )
          }
        />
        <Stack.Screen
          name="profile/[username]"
          options={{
            animation: "slide_from_right",
            animationDuration: 250,
          }}
        />
        <Stack.Screen name="profile/edit" options={modalTransitionConfig} />
        <Stack.Screen
          name="events/create"
          options={{ ...fullScreenModalConfig, headerShown: true }}
        />
        <Stack.Screen
          name="events/[id]"
          options={({ route }) =>
            dvntEventTransition(
              String((route.params as any)?.id ?? ""),
              motionTier,
            )
          }
        />
        <Stack.Screen name="checkout/review" options={modalTransitionConfig} />
        <Stack.Screen name="checkout/success" options={modalTransitionConfig} />
        <Stack.Screen
          name="story/[id]"
          options={({ route }) =>
            dvntStoryTransition(
              String((route.params as any)?.id ?? ""),
              motionTier,
            )
          }
        />
        {/* `ticket/` has its own _layout, so this stack's child is the GROUP
            `ticket`, not `ticket/[id]`. Naming the leaf meant expo-router
            matched nothing ("No route named ticket/[id] exists in nested
            children") and the shared-element transition never applied. */}
        <Stack.Screen
          name="ticket"
          options={({ route }) =>
            dvntTicketTransition(
              String((route.params as any)?.id ?? ""),
              motionTier,
            )
          }
        />
        <Stack.Screen
          name="story/create"
          options={{ ...fullScreenModalConfig, headerShown: true }}
        />
        <Stack.Screen
          name="story/editor"
          options={{ ...fullScreenModalConfig, animation: "fade" }}
        />
        <Stack.Screen name="crop-preview" options={{ headerShown: true }} />
        <Stack.Screen name="chat" />
        <Stack.Screen
          name="call"
          options={{ presentation: "fullScreenModal", animation: "fade" }}
        />
        <Stack.Screen
          name="comments"
          options={{
            headerShown: false,
            presentation: "transparentModal",
            animation: "slide_from_bottom",
            animationDuration: 250,
            contentStyle: { backgroundColor: "transparent" },
          }}
        />
        <Stack.Screen
          name="camera"
          options={{ ...fullScreenModalConfig, animation: "fade" }}
        />
      </Stack>
      </AppDrawerHost>
      {/* PERSISTENT: verified-only popup. Opened by useVerifiedGate before a
          verified-only action, or by a participation rail's refusal. Renders
          nothing while closed, and never opens while enforcement is off. */}
      <VerifiedOnlyPopup />
      <MapSharingConsent active={Boolean(memberAccountKey) && memberPath === "/"} promptOnly />
      {/* Passive payout setup nudge. Never blocks purchases or sign-in. */}
      <PayoutSetupReminderNative />
      {/* PERSISTENT: Weather overlay — renders ON TOP of screens.
          pointerEvents="none" — touches pass through to content below. */}
      <WeatherReanimatedOverlay />
      {/* PERSISTENT: incoming-call listener. Subscribes to call_signals and
          presents the accept/decline sheet over whatever is on screen.
          It also owns the WATCH call path — pushCallToWatch /
          registerWatchCallHandler are fired from inside it — so while this was
          unmounted, incoming calls rang on neither the phone nor the wrist. */}
      <IncomingCallOverlay />
      {/* WeatherGPUEngine disabled — NOT for a missing native module.
          react-native-webgpu is installed; the engine reaches for
          `useCanvasEffect`, which the renamed package does not export. See
          WeatherGPUEngine.tsx. */}
      {/* {isWebGPUAvailable() && <WeatherGPUEngine />} */}
    </>
  );
}
