/**
 * Membership / paywall screen (web fork — Metro resolves the .native.tsx
 * sibling on iOS/Android, which sells via IAP).
 *
 * Reads the user's resolved entitlements (useEntitlements) and shows their
 * current plan plus the full tier ladder from the shared subscription model
 * (VIP flagged "Most Popular"). On the web, selling stays on the Stripe rail:
 * the upgrade CTA opens the web /pricing page to complete checkout.
 */
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useCallback } from "react";
import { billingSummary } from "@dvnt/app/lib/subscription/billing-summary";
import { useLynkRoomSeatCap } from "@dvnt/app/lib/api/lynk-seat-cap";
import { PLAN_RANK, planSneakyBullets } from "@dvnt/app/lib/subscription/plans";
import Animated from "react-native-reanimated";
import { Check, Crown, ExternalLink } from "lucide-react-native";
import { useEntitlements } from "@dvnt/app/lib/subscription/use-entitlements";
import {
  PLANS,
  MEMBERSHIP_PLAN_KEYS,
  type PlanKey,
} from "@dvnt/app/lib/subscription";
import type { MembershipBilling } from "./billing";
import { color, semantic } from "@dvnt/app/lib/theme";

/** Shared signature with the native fork. `billing` is the native IAP seam —
 *  meaningless on the web (Stripe checkout lives on /pricing), so it is
 *  accepted and ignored here to keep one contract for importers. */
export interface MembershipScreenProps {
  billing?: MembershipBilling | null;
}

const WEB_BASE =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((globalThis as any)?.process?.env?.EXPO_PUBLIC_WEB_URL as string) ||
  "https://dvntapp.live";

const C = {
  bg: color.inkDeep,
  card: "rgba(18,20,30,0.92)",
  border: "rgba(255,255,255,0.12)",
  text: "#FAFAF9",
  muted: "rgba(231,229,228,0.66)",
  cyan: semantic.info,
  magenta: color.magenta,
  purple: color.violet,
};

function price(cents: number) {
  if (cents === 0) return "$0";
  return `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;
}

async function openPricing(planKey?: PlanKey) {
  const path = `/pricing${planKey ? `?plan=${planKey}` : ""}`;
  if (Platform.OS === "web") {
    // Same origin, same tab — never depend on WEB_BASE resolving on web
    // (EXPO_PUBLIC_WEB_URL isn't in the Next build; the old absolute URL
    // pointed at the dvnt.app fallback, a dead domain).
    (globalThis as typeof globalThis & { location?: Location }).location?.assign(
      path,
    );
    return;
  }
  const url = `${WEB_BASE}${path}`;
  try {
    const WebBrowser = await import("expo-web-browser");
    await WebBrowser.openBrowserAsync(url);
  } catch {
    const { Linking } = await import("react-native");
    Linking.openURL(url);
  }
}

export function MembershipScreen(_props: MembershipScreenProps = {}) {
  const { entitlements, records, isLoading, isError } = useEntitlements();
  const seatCap = useLynkRoomSeatCap();
  const { isComplimentary } = billingSummary(records);
  const currentKey = entitlements.planKey;

  // Web sells DIRECTLY via Stripe (two-rail law: Stripe on web, RC on
  // mobile — the native fork is MembershipScreen.native.tsx). Same call the
  // /pricing page makes; on failure fall back to /pricing so the user is
  // never stranded.
  const onUpgrade = useCallback(async (k: PlanKey) => {
    if (isLoading || isError || (isComplimentary && PLAN_RANK[k] <= PLAN_RANK[currentKey])) return;
    if (Platform.OS !== "web") {
      openPricing(k);
      return;
    }
    try {
      // Use supabase.functions.invoke — NOT a raw fetch. A raw cross-origin
      // fetch to the functions host fails the preflight in browsers ("Failed
      // to fetch"); invoke sends apikey + handles CORS the way the gateway
      // expects. This is the exact mechanism the working sneaky-billing web
      // checkout uses. (The /pricing page's raw-fetch has the same latent
      // bug — it should move to invoke too.)
      const { requireBetterAuthToken } = await import(
        "@dvnt/app/lib/auth/identity"
      );
      const { supabase } = await import("@dvnt/app/lib/supabase/client");
      const token = await requireBetterAuthToken();
      const { data, error } = await supabase.functions.invoke(
        "membership-checkout",
        {
          body: { plan_key: k },
          headers: { Authorization: `Bearer ${token}`, "x-auth-token": token },
        },
      );
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data?.url) {
        (globalThis as typeof globalThis & { location?: Location }).location?.assign(
          data.url,
        );
        return;
      }
      throw new Error("No checkout URL returned");
    } catch (e) {
      console.error("[membership] checkout failed", e);
      openPricing(k);
    }
  }, [isLoading, isError, isComplimentary, currentKey]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Animated.Text style={styles.kicker}>DVNT Membership</Animated.Text>
      <Animated.Text style={styles.title}>
        REAL PEOPLE. REAL CONNECTIONS.
      </Animated.Text>
      <Animated.Text style={styles.sub}>
        Unlock the best of our app and events. Every membership includes Sneaky
        Lynk access.
      </Animated.Text>

      {/* Current plan banner */}
      <View style={styles.currentBanner}>
        <Crown size={18} color={C.magenta} />
        <Animated.Text style={styles.currentText}>
          {isLoading
            ? "Checking your plan…"
            : isError ? "Could not verify your membership. Please refresh."
            : isComplimentary ? `You're on complimentary ${PLANS[currentKey].name}`
            : `You're on ${PLANS[currentKey].name}`}
        </Animated.Text>
      </View>

      {MEMBERSHIP_PLAN_KEYS.map((key) => {
        const p = PLANS[key];
        const isCurrent = key === currentKey;
        const bullets = [...planSneakyBullets(p.bullets.sneaky, seatCap), ...p.bullets.events];
        return (
          <View
            key={key}
            style={[
              styles.card,
              p.recommended && styles.cardRec,
              isCurrent && styles.cardCurrent,
            ]}
          >
            <View style={styles.cardHead}>
              <Animated.Text style={styles.planName}>{p.name}</Animated.Text>
              {p.recommended ? (
                <Animated.Text style={styles.badge}>Most Popular</Animated.Text>
              ) : null}
              {isCurrent ? (
                <Animated.Text style={styles.current}>Current</Animated.Text>
              ) : null}
            </View>
            <View style={styles.priceRow}>
              <Animated.Text style={styles.price}>
                {isCurrent && isComplimentary ? "Complimentary" : price(p.priceCents)}
              </Animated.Text>
              {!(isCurrent && isComplimentary) ? <Animated.Text style={styles.per}>/month</Animated.Text> : null}
            </View>
            {p.positioning ? (
              <Animated.Text style={styles.pos}>{p.positioning}</Animated.Text>
            ) : null}

            <View style={styles.bullets}>
              {bullets.map((b) => (
                <View key={b} style={styles.bulletRow}>
                  <Check size={15} color={C.cyan} />
                  <Animated.Text style={styles.bulletText}>{b}</Animated.Text>
                </View>
              ))}
            </View>

            {!isLoading && !isError && !isCurrent && key !== "free" && (!isComplimentary || PLAN_RANK[key] > PLAN_RANK[currentKey]) ? (
              <Pressable
                onPress={() => onUpgrade(key)}
                style={[styles.cta, p.recommended && styles.ctaRec]}
                accessibilityRole="button"
              >
                <Animated.Text style={styles.ctaText}>
                  {p.recommended ? "Get VIP" : "Choose plan"}
                </Animated.Text>
                <ExternalLink size={15} color="#0A0118" />
              </Pressable>
            ) : null}
          </View>
        );
      })}

      <Animated.Text style={styles.fineprint}>
        {Platform.OS === "web"
          ? "Secure checkout via Stripe. Cancel anytime."
          : "Plans are managed on the web. Choosing a plan opens dvntapp.live to complete checkout securely."}
      </Animated.Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 20, paddingBottom: 60, gap: 12 },
  kicker: {
    color: C.cyan,
    fontFamily: "monospace",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 3,
    textTransform: "uppercase",
  },
  title: {
    color: C.text,
    fontFamily: "Republica-Minor",
    fontSize: 30,
    fontWeight: "800",
    letterSpacing: 1,
    marginTop: 6,
  },
  sub: { color: C.muted, fontSize: 15, lineHeight: 22, marginTop: 4 },
  currentBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255,91,252,0.1)",
    borderColor: "rgba(255,91,252,0.3)",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginTop: 8,
  },
  currentText: { color: C.text, fontWeight: "700", fontSize: 15 },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    padding: 18,
    marginTop: 4,
  },
  cardRec: { borderColor: C.magenta },
  cardCurrent: { borderColor: C.cyan },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  planName: {
    color: C.text,
    fontFamily: "Republica-Minor",
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  badge: {
    color: "#0A0118",
    backgroundColor: C.magenta,
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: "hidden",
  },
  current: {
    color: C.cyan,
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: 8 },
  price: { color: C.text, fontSize: 32, fontWeight: "800", letterSpacing: -1 },
  per: { color: C.muted, fontSize: 13 },
  pos: { color: C.muted, fontSize: 14, marginTop: 6 },
  bullets: { gap: 7, marginTop: 14 },
  bulletRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  bulletText: { color: "rgba(245,245,244,0.82)", fontSize: 14, lineHeight: 20, flex: 1 },
  cta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 16,
    paddingVertical: 12,
    borderRadius: 13,
    backgroundColor: C.purple,
  },
  ctaRec: { backgroundColor: C.magenta },
  ctaText: { color: "#0A0118", fontWeight: "800", fontSize: 14 },
  fineprint: { color: "rgba(231,229,228,0.5)", fontSize: 12, lineHeight: 18, marginTop: 10 },
});
