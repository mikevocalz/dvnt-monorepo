/** Quantity-aware price resolved by the same DB logic used by the locked hold. */
type PriceRpc = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

type TierPrice = { ok: true; unit: number } | { ok: false; code: string; message: string };

export function tierPricingFailure(code: string, remaining?: number): string {
  if (code === "price_band_limit" && Number.isSafeInteger(remaining) && remaining! > 0) {
    return `Only ${remaining} ticket${remaining === 1 ? "" : "s"} left at this price. Reduce your quantity and try again.`;
  }
  if (code === "quote_changed") return "This ticket price changed. Review the new total before paying.";
  return "Could not verify the current ticket price. Try again.";
}

export async function checkoutTierPrice(client: PriceRpc, tierId: string, quantity: number): Promise<TierPrice> {
  const { data, error } = await client.rpc("ticket_checkout_price", { p_tier_id: tierId, p_quantity: quantity });
  if (error || !data || typeof data !== "object") {
    return { ok: false, code: "pricing_unavailable", message: tierPricingFailure("pricing_unavailable") };
  }
  const decision = data as { ok?: boolean; unit_price_cents?: number; error?: string; remaining?: number };
  if (decision.ok === true && Number.isSafeInteger(decision.unit_price_cents) && decision.unit_price_cents! >= 0) {
    return { ok: true, unit: decision.unit_price_cents! };
  }
  const code = decision.error === "price_band_limit" ? "price_band_limit" : "pricing_unavailable";
  return { ok: false, code, message: tierPricingFailure(code, decision.remaining) };
}
