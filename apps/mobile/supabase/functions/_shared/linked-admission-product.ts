// The existing product ticket still owns its price, capacity, sale hours and
// QR credential. This rule only determines *where* it may be sold online.
type ServerTier = {
  id: string; event_id: number; category: string | null; online_sale_mode?: string | null;
};
type CartLine = { tierId: string | null; category: string; quantity: number };

export function isAdmissionCheckoutProduct(tier: ServerTier): boolean {
  return tier.category === "product" && tier.online_sale_mode === "with_admission";
}

/** Run against authoritative tier rows before the existing paid-cart hold.
 * Returns false for a stale/misclassified linked product; an ordinary cart
 * must not change behavior just because a tier lacks the new optional field.
 */
export function admitsLinkedProductCart(
  eventId: number, buyerId: string | null, cart: readonly CartLine[], tiers: readonly ServerTier[],
): boolean {
  const byId = new Map(tiers.map(t => [t.id, t]));
  const linked = cart.filter(line => {
    const tier = line.tierId ? byId.get(line.tierId) : undefined;
    return !!tier && isAdmissionCheckoutProduct(tier);
  });
  if (!linked.length) return true;
  if (!buyerId?.trim() || !Number.isSafeInteger(eventId) || eventId < 1) return false;

  let admissionCount = 0;
  let productCount = 0;
  const limit = (line: CartLine) => Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 20;
  for (const line of cart) {
    if (!line.tierId) continue;
    const tier = byId.get(line.tierId);
    if (!tier || tier.event_id !== eventId || tier.category !== line.category || !limit(line)) return false;
    if (tier.category === "admission") admissionCount += line.quantity;
    if (isAdmissionCheckoutProduct(tier)) productCount += line.quantity;
  }
  return productCount > 0 && productCount <= admissionCount;
}

/** Read only the server-owned sale mode and category. A failed read blocks
 * the affected checkout rather than silently permitting a different basket. */
type LinkedProductReadClient = {
  from(table: "ticket_types"): {
    select(columns: "id,event_id,category,online_sale_mode"): {
      in(column: "id", ids: string[]): PromiseLike<{ data: ServerTier[] | null; error: unknown }>;
    };
  };
};
export async function checkLinkedProductCart(
  client: unknown,
  eventId: number, buyerId: string, lines: readonly CartLine[],
): Promise<boolean> {
  // Only this fixed, extensively tested projection crosses the client boundary.
  const db = client as LinkedProductReadClient;
  const ids = [...new Set(lines.flatMap(l => l.tierId ? [l.tierId] : []))];
  if (!ids.length) return true;
  const { data, error } = await db.from("ticket_types").select("id,event_id,category,online_sale_mode").in("id", ids);
  return !error && !!data && data.length === ids.length && admitsLinkedProductCart(eventId, buyerId, lines, data);
}
