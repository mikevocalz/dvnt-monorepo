import { eventSalesClosed } from "../events/event-time.ts";
import { webEventPurchaseRoute } from "./web-event-purchase-route.ts";

type ShareableEvent = NonNullable<Parameters<typeof webEventPurchaseRoute>[1]> &
  NonNullable<Parameters<typeof eventSalesClosed>[0]> & { status?: string | null };

/** A public navigation link, not an invite, entitlement, hold or payment link. */
export function guestCheckoutLink(event: ShareableEvent | null | undefined, now = Date.now()): string | null {
  if (!event || event.status !== "active" || eventSalesClosed(event, now) ||
      webEventPurchaseRoute(false, event, now) !== "guest") return null;
  const id = String(event.id ?? "");
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return null;
  return `https://dvntapp.live/public/events/${id}?section=tickets`;
}

export function requestedGuestCheckoutSection(search: Pick<URLSearchParams, "getAll"> | null | undefined): boolean {
  const sections = search?.getAll("section");
  return sections?.length === 1 && sections[0] === "tickets";
}
