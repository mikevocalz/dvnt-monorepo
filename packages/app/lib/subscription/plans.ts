/**
 * Plan catalog — prices, marketing copy, and the raw entitlement values for
 * every plan. This is the ONE place plan facts live; UI, the resolver, and
 * (mirrored) the server read from here. Stripe price ids are NOT here — the
 * server maps planKey → price via env (see SUBSCRIPTION_PRICE_ENV below).
 */
import type {
  Entitlements,
  PlanKey,
  ProductFamily,
} from "./types.ts";
import { lynkDurationLabel, lynkPeopleLabel, lynkPriceLabel, formatUsd } from "./lynk-plan-copy.ts";

/** Per-plan entitlement values (everything except family/planKey). */
type PlanEntitlements = Omit<Entitlements, "family" | "planKey">;

export interface PlanDef {
  key: PlanKey;
  family: ProductFamily;
  name: string;
  /** Price in cents, billed monthly. */
  priceCents: number;
  positioning?: string;
  /** Highlight as the recommended / "Most Popular" plan (VIP, per product). */
  recommended?: boolean;
  /** Name of the server-side env var holding this plan's Stripe price id. */
  stripePriceEnv?: string;
  /**
   * RevenueCat product identifier (mobile rail). By contract this equals the
   * plan key: it is the App Store / Test Store `store_identifier` verbatim,
   * and the Play `subscriptionId` half of Google's `subscriptionId:basePlanId`
   * webhook form. See planKeyFromRCProductId for the normalization.
   */
  revenueCatProductId?: string;
  /**
   * Short marketing bullets for the paywall UI. The room size bullet is not
   * here: screens add it from the server seat cap with planSneakyBullets.
   */
  bullets: { sneaky: string[]; events: string[] };
  entitlements: PlanEntitlements;
}

/** Baseline (free) capabilities, spread+overridden by paid plans below. */
const FREE_ENTITLEMENTS: PlanEntitlements = {
  sneakyLynkAccess: true,
  sessionMinutes: 5,
  // null = no monthly *count* cap. Free hosting is gated by duration (5 min),
  // not by a session count. Only Core (3) / Insider (5) cap the number of
  // hosted sessions per month. Room size is not a plan entitlement: every
  // plan's Lynk holds lynk_room_seat_cap() people (lib/api/lynk-seat-cap.ts).
  monthlyHostSessions: null,
  faceForAccess: false,
  blockAccounts: false,
  muteChat: false,
  monitorRooms: false,
  eventNetworkingRooms: false,
  vipRooms: false,
  recurringPrivateGroups: false,
  postEventAfterparties: false,
  inviteOnlyRooms: false,
  memberBadge: false,
  priorityRsvp: false,
  earlyTicketAccess: false,
  eventAllowance: 0,
  eventAllowancePeriod: null,
  anyProducedEventAccess: false,
  vipAdmission: false,
  expeditedEntry: false,
  coatCheck: false,
  partnerEventDiscounts: false,
  quarterlyMerchDrops: false,
  inviteOnlyExperiences: false,
  limitedCapacityPriority: false,
  featuredMemberStatus: false,
  experimentalFeatures: false,
  adsGoogleFree: false,
};

/** Paid Sneaky-Lynk host controls shared by tier 1/2 and membership Core+. */
const PAID_HOST_CONTROLS = {
  faceForAccess: true,
  blockAccounts: true,
  muteChat: true,
  monitorRooms: true,
} as const;

/** Entitlements per plan, named so the bullets below can quote them. */
const ENT = {
  free: { ...FREE_ENTITLEMENTS },
  sneaky_tier_1: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    ...PAID_HOST_CONTROLS,
    sessionMinutes: 30,
    monthlyHostSessions: null,
  },
  sneaky_tier_2: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    ...PAID_HOST_CONTROLS,
    sessionMinutes: 30,
    monthlyHostSessions: null,
  },
  dvnt_core: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    faceForAccess: true,
    blockAccounts: true,
    muteChat: true,
    sessionMinutes: 30,
    monthlyHostSessions: 3,
    memberBadge: true,
    priorityRsvp: true,
    eventAllowance: 1,
    eventAllowancePeriod: "quarter",
  },
  dvnt_insider: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    ...PAID_HOST_CONTROLS,
    sessionMinutes: 30,
    monthlyHostSessions: 5,
    eventNetworkingRooms: true,
    memberBadge: true,
    priorityRsvp: true,
    earlyTicketAccess: true,
    eventAllowance: 1,
    eventAllowancePeriod: "month",
  },
  dvnt_vip: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    ...PAID_HOST_CONTROLS,
    sessionMinutes: 30,
    monthlyHostSessions: null,
    eventNetworkingRooms: true,
    vipRooms: true,
    recurringPrivateGroups: true,
    postEventAfterparties: true,
    memberBadge: true,
    priorityRsvp: true,
    earlyTicketAccess: true,
    eventAllowance: null,
    eventAllowancePeriod: null,
    anyProducedEventAccess: true,
    vipAdmission: true,
    expeditedEntry: true,
    coatCheck: true,
  },
  dvnt_founders_circle: {
    ...FREE_ENTITLEMENTS,
    // Every paid tier: no Google advertising. Promoted events still appear.
    adsGoogleFree: true,
    ...PAID_HOST_CONTROLS,
    sessionMinutes: 30,
    monthlyHostSessions: null,
    eventNetworkingRooms: true,
    vipRooms: true,
    recurringPrivateGroups: true,
    postEventAfterparties: true,
    inviteOnlyRooms: true,
    memberBadge: true,
    priorityRsvp: true,
    earlyTicketAccess: true,
    eventAllowance: null,
    eventAllowancePeriod: null,
    anyProducedEventAccess: true,
    vipAdmission: true,
    expeditedEntry: true,
    coatCheck: true,
    partnerEventDiscounts: true,
    quarterlyMerchDrops: true,
    inviteOnlyExperiences: true,
    limitedCapacityPriority: true,
    featuredMemberStatus: true,
    experimentalFeatures: true,
  },
} satisfies Record<PlanKey, PlanEntitlements>;

export const PLANS: Record<PlanKey, PlanDef> = {
  free: {
    key: "free",
    family: "dvnt_membership",
    name: "Free",
    priceCents: 0,
    positioning: "Get a feel for the room.",
    bullets: {
      sneaky: [
        lynkDurationLabel(ENT.free.sessionMinutes),
        "Basic access",
      ],
      events: ["RSVP to free events", "Buy tickets at standard pricing"],
    },
    entitlements: ENT.free,
  },

  // ── Standalone Sneaky Lynk family ──
  sneaky_tier_1: {
    key: "sneaky_tier_1",
    family: "sneaky_lynk",
    name: "Sneaky Tier 1",
    priceCents: 1500,
    positioning: "Host and connect on your terms.",
    stripePriceEnv: "STRIPE_PRICE_SNEAKY_TIER_1",
    revenueCatProductId: "sneaky_tier_1",
    bullets: {
      sneaky: [
        lynkDurationLabel(ENT.sneaky_tier_1.sessionMinutes),
        "Host controls included",
      ],
      events: [],
    },
    entitlements: ENT.sneaky_tier_1,
  },
  sneaky_tier_2: {
    key: "sneaky_tier_2",
    family: "sneaky_lynk",
    name: "Sneaky Tier 2",
    priceCents: 2500,
    positioning: "Host and connect with premium controls.",
    stripePriceEnv: "STRIPE_PRICE_SNEAKY_TIER_2",
    revenueCatProductId: "sneaky_tier_2",
    bullets: {
      sneaky: [
        lynkDurationLabel(ENT.sneaky_tier_2.sessionMinutes),
        "Host controls included",
      ],
      events: [],
    },
    entitlements: ENT.sneaky_tier_2,
  },

  // ── DVNT Membership family (includes Sneaky Lynk) ──
  dvnt_core: {
    key: "dvnt_core",
    family: "dvnt_membership",
    name: "Core",
    priceCents: 2500,
    positioning: "Become a member.",
    stripePriceEnv: "STRIPE_PRICE_DVNT_CORE",
    revenueCatProductId: "dvnt_core",
    bullets: {
      sneaky: [
        "Host up to 3 sessions / month",
        lynkDurationLabel(ENT.dvnt_core.sessionMinutes),
        "Face For Access, Block, Mute controls",
      ],
      events: ["1 DVNT event / quarter", "Priority RSVP", "Member badge"],
    },
    entitlements: ENT.dvnt_core,
  },
  dvnt_insider: {
    key: "dvnt_insider",
    family: "dvnt_membership",
    name: "Insider",
    priceCents: 5000,
    positioning: "Level up your connections.",
    stripePriceEnv: "STRIPE_PRICE_DVNT_INSIDER",
    revenueCatProductId: "dvnt_insider",
    bullets: {
      sneaky: [
        "All Core features",
        "Host up to 5 sessions / month",
        lynkDurationLabel(ENT.dvnt_insider.sessionMinutes),
        "Event-specific networking rooms",
      ],
      events: ["1 DVNT event / month", "Priority RSVP", "Early ticket access"],
    },
    entitlements: ENT.dvnt_insider,
  },
  dvnt_vip: {
    key: "dvnt_vip",
    family: "dvnt_membership",
    name: "VIP",
    priceCents: 7500,
    positioning: "All access to DVNT Events.",
    recommended: true, // "Most Popular" per product requirement
    stripePriceEnv: "STRIPE_PRICE_DVNT_VIP",
    revenueCatProductId: "dvnt_vip",
    bullets: {
      sneaky: [
        "Unlimited hosting sessions",
        lynkDurationLabel(ENT.dvnt_vip.sessionMinutes),
        "VIP-only & recurring private rooms",
        "Post-event digital after-parties",
      ],
      events: [
        "Any DVNT-produced event",
        "VIP admission + expedited entry",
        "Coat check included",
      ],
    },
    entitlements: ENT.dvnt_vip,
  },
  dvnt_founders_circle: {
    key: "dvnt_founders_circle",
    family: "dvnt_membership",
    name: "Founders Circle",
    priceCents: 15000,
    positioning: "The ultimate level of access.",
    stripePriceEnv: "STRIPE_PRICE_DVNT_FOUNDERS",
    revenueCatProductId: "dvnt_founders_circle",
    bullets: {
      sneaky: [
        "Unlimited hosting sessions",
        lynkDurationLabel(ENT.dvnt_founders_circle.sessionMinutes),
        "Exclusive invite-only rooms",
        "Early access to experimental features",
        "Featured Member status",
      ],
      events: [
        "Any DVNT-produced event + VIP perks",
        "Partner event discounts",
        "Quarterly merch drops & invite-only experiences",
      ],
    },
    entitlements: ENT.dvnt_founders_circle,
  },
};

/** Ordered for UI columns. */
export const SNEAKY_PLAN_KEYS: PlanKey[] = ["free", "sneaky_tier_1", "sneaky_tier_2"];
export const MEMBERSHIP_PLAN_KEYS: PlanKey[] = [
  "free",
  "dvnt_core",
  "dvnt_insider",
  "dvnt_vip",
  "dvnt_founders_circle",
];

/** Tier rank for upgrade/downgrade comparisons within a family. */
export const PLAN_RANK: Record<PlanKey, number> = {
  free: 0,
  sneaky_tier_1: 1,
  sneaky_tier_2: 2,
  dvnt_core: 3,
  dvnt_insider: 4,
  dvnt_vip: 5,
  dvnt_founders_circle: 6,
};

/** Map of planKey → the env var the server reads for its Stripe price id. */
export const SUBSCRIPTION_PRICE_ENV: Partial<Record<PlanKey, string>> =
  Object.fromEntries(
    Object.values(PLANS)
      .filter((p) => p.stripePriceEnv)
      .map((p) => [p.key, p.stripePriceEnv as string]),
  );

/**
 * planKey → product family, derived from PLANS (never hand-written). The
 * RevenueCat webhook keeps a hand-mirrored copy (FAMILY_BY_PLAN_KEY — Deno
 * functions can't import this package); the same sync test that guards
 * RC_PRODUCT_TO_PLAN_KEY asserts the two stay identical.
 */
export const PLAN_FAMILY: Record<PlanKey, ProductFamily> = Object.fromEntries(
  Object.values(PLANS).map((p) => [p.key, p.family]),
) as Record<PlanKey, ProductFamily>;

/**
 * RC product id → plan key, derived from PLANS (never hand-written). The
 * RevenueCat webhook keeps a hand-mirrored copy (Deno functions can't import
 * this package); apps/mobile/supabase/__tests__/rc-product-map.sync.test.ts
 * asserts the two stay identical.
 */
export const RC_PRODUCT_TO_PLAN_KEY: Record<string, PlanKey> =
  Object.fromEntries(
    Object.values(PLANS)
      .filter((p) => p.revenueCatProductId)
      .map((p) => [p.revenueCatProductId as string, p.key]),
  );

/**
 * Resolve a RevenueCat webhook `product_id` to a plan key. The App Store /
 * Test Store deliver the bare product id (`dvnt_core`); Play delivers
 * Google's `subscriptionId:basePlanId` form (`dvnt_core:monthly`) — strip
 * everything from the first `:` before lookup. Unknown products return null:
 * callers MUST fail closed (I2) — the raw id would violate the
 * membership_plans FK.
 */
export function planKeyFromRCProductId(productId: string): PlanKey | null {
  const base = productId.split(":", 1)[0];
  return RC_PRODUCT_TO_PLAN_KEY[base] ?? null;
}

/** The hosting-limit slice of a plan's entitlements (null = unlimited). */
export interface PlanCaps {
  monthlyHostSessions: number | null;
  sessionMinutes: number | null;
}

/**
 * Per-plan caps, derived from PLANS.entitlements. Server-side mirrors
 * (e.g. video_create_room's MEMBERSHIP_MAX_PARTICIPANTS) are asserted
 * against this instead of being trusted on faith.
 */
export const PLAN_CAPS: Record<PlanKey, PlanCaps> = Object.fromEntries(
  Object.values(PLANS).map((p) => [
    p.key,
    {
      monthlyHostSessions: p.entitlements.monthlyHostSessions,
      sessionMinutes: p.entitlements.sessionMinutes,
    },
  ]),
) as Record<PlanKey, PlanCaps>;

/**
 * A plan's Sneaky Lynk bullets with the room size first. The size is the
 * server seat cap, the same on every plan, so a plan can never advertise more
 * seats than its rooms get. While the cap is unknown (loading, or the read
 * failed) the size bullet is left out rather than guessed.
 */
export function planSneakyBullets(bullets: readonly string[], seatCap: number | undefined): string[] {
  return typeof seatCap === "number" ? [lynkPeopleLabel(seatCap), ...bullets] : [...bullets];
}

export function getPlan(key: PlanKey): PlanDef {
  return PLANS[key];
}

/** Legacy Stripe-era plan_id values still stored on sneaky_subscriptions rows. */
export const SNEAKY_LEGACY_PLAN_ID = {
  free: "free",
  sneaky_tier_1: "host_25",
  sneaky_tier_2: "host_50",
} as const;

export type SneakyPlanKey = keyof typeof SNEAKY_LEGACY_PLAN_ID;
export type SneakyLegacyPlanId = (typeof SNEAKY_LEGACY_PLAN_ID)[SneakyPlanKey];

/** Everything a screen shows about a Sneaky Lynk plan, derived from PLANS. */
export interface LynkPlanFacts {
  key: SneakyPlanKey;
  legacyId: SneakyLegacyPlanId;
  name: string;
  priceCents: number;
  /** "$15", or "Free" for the free plan. */
  price: string;
  /** "a month", or "" for the free plan. */
  priceNote: string;
  /** "$15 a month" or "Free". */
  priceLabel: string;
  sessionMinutes: number | null;
  durationLabel: string;
  /** The plan's own bullets, without the room size (see planSneakyBullets). */
  features: string[];
}

export function lynkPlanFacts(key: SneakyPlanKey): LynkPlanFacts {
  const plan = PLANS[key];
  const { sessionMinutes } = plan.entitlements;
  return {
    key,
    legacyId: SNEAKY_LEGACY_PLAN_ID[key],
    name: plan.name,
    priceCents: plan.priceCents,
    price: plan.priceCents === 0 ? "Free" : formatUsd(plan.priceCents),
    priceNote: plan.priceCents === 0 ? "" : "a month",
    priceLabel: lynkPriceLabel(plan.priceCents),
    sessionMinutes,
    durationLabel: lynkDurationLabel(sessionMinutes),
    features: [...plan.bullets.sneaky],
  };
}

/** Free, Tier 1, Tier 2 in display order. */
export const LYNK_PLANS: readonly LynkPlanFacts[] = SNEAKY_PLAN_KEYS.filter(
  (k): k is SneakyPlanKey => Object.hasOwn(SNEAKY_LEGACY_PLAN_ID, k),
).map(lynkPlanFacts);

export const LYNK_PAID_PLANS: readonly LynkPlanFacts[] = LYNK_PLANS.filter(
  (p) => p.priceCents > 0,
);

export function lynkPlanByLegacyId(id: string): LynkPlanFacts | undefined {
  return LYNK_PLANS.find((p) => p.legacyId === id);
}
