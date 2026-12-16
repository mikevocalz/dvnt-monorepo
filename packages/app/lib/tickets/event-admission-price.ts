import { filterBuyerVisibleTiers, tierDisplayPriceCents, type TierVisibilityInput, type TierInventory } from "./pricing.ts";

export type AdmissionTierPrice = TierVisibilityInput & {
  name?: string | null;
  tier_type?: string | null;
  category?: string | null;
  sale_end?: string | null;
  status?: string | null;
  price_cents?: number | null;
  priceCents?: number | null;
  price?: number | null;
  quantity_total?: number | null;
  quantity_sold?: number | null;
  price_schedule?: TierInventory["price_schedule"];
  sub_allocations?: TierInventory["sub_allocations"];
};

export function publicAdmissionPrice(
  tiers: AdmissionTierPrice[],
  nowMs: number = Date.now(),
): { cents: number; mixed: boolean; generalAdmission: boolean } | null {
  const prices = filterBuyerVisibleTiers(tiers, undefined, nowMs).visible
    .filter((t) => (t.category ?? "admission") === "admission"
      && (!t.sale_end || Date.parse(t.sale_end) >= nowMs)
      && t.tier_type !== "comp"
      && (!t.status || t.status === "on_sale"))
    .flatMap((t) => {
      const raw = t.price_cents ?? t.priceCents ?? (t.price != null ? t.price * 100 : null);
      if (raw == null || !Number.isFinite(raw) || raw < 0) return [];
      return [{ tier: t, cents: tierDisplayPriceCents(
        t.price_cents == null ? null : { ...t, price_cents: t.price_cents, quantity_total: t.quantity_total ?? null },
        { ...t },
        nowMs,
      ) }];
    });
  if (!prices.length) return null;
  // The organizer's canonical GA wins over any cheaper VIP, promotion or
  // secondary admission. Older/custom names may still be explicitly typed GA.
  const namedGa = prices.filter(({ tier }) => /^(general[ -]+admission|g\.?\s*a\.?)$/i.test(tier.name?.trim() ?? ""));
  const ga = namedGa.length ? namedGa : prices.filter(({ tier }) => tier.tier_type === "ga");
  if (ga.length) return { cents: Math.min(...ga.map(({ cents }) => cents)), mixed: false, generalAdmission: true };

  const paid = prices.filter(({ cents }) => cents > 0);
  return {
    cents: paid.length ? Math.min(...paid.map(({ cents }) => cents)) : 0,
    mixed: paid.length > 0 && paid.length < prices.length,
    generalAdmission: false,
  };
}

export function eventAdmissionBadge(
  tiers: AdmissionTierPrice[],
  legacyPrice: unknown,
  ticketingEnabled: boolean,
  nowMs: number = Date.now(),
): string | null {
  const price = publicAdmissionPrice(tiers, nowMs);
  if (price?.mixed) return "Free and paid tickets";
  const cents = price?.cents ?? (
    tiers.length === 0 && (!ticketingEnabled || Number(legacyPrice) > 0) && legacyPrice != null
      ? Math.round(Number(legacyPrice) * 100) : null
  );
  if (cents == null || !Number.isFinite(cents) || cents < 0) return null;
  return cents > 0 ? `${price?.generalAdmission ? "" : "From "}$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}` : "Free";
}
