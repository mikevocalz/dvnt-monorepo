import { loginPathWithReturn } from "../auth/return-to.ts";

type PurchaseEvent = {
  id?: string | number | null;
  ageRestriction?: string | null;
  visibility?: string | null;
  nsfw?: boolean | null;
  isHidden?: boolean | null;
  publishAt?: string | null;
};

/** Match the guest quote's eligibility without widening server-side access. */
export function webEventPurchaseRoute(
  authenticated: boolean,
  event: PurchaseEvent | null | undefined,
  now = Date.now(),
): "member" | "guest" | "sign-in" {
  if (authenticated) return "member";
  if (!event || event.visibility !== "public" || event.isHidden === true) return "sign-in";
  // AFTER PLAY only; see server-owned eligibility in guest-birthday.ts.
  if (event.nsfw === true &&
    !(String(event.id) === "133" && event.ageRestriction === "21+")) return "sign-in";
  if (event.publishAt) {
    const publishedAt = Date.parse(event.publishAt);
    if (!Number.isFinite(publishedAt) || publishedAt > now) return "sign-in";
  }
  return "guest";
}

/** Resume on the same member event; keep only supported ticketing parameters. */
export function webEventPurchaseLogin(
  eventId: string,
  search: Pick<URLSearchParams, "getAll"> | null | undefined,
): string {
  if (!/^[1-9]\d*$/.test(eventId) || !Number.isSafeInteger(Number(eventId))) return loginPathWithReturn();
  const query = new URLSearchParams();
  for (const key of ["ref", "promo", "serviceTier"]) {
    const values = search?.getAll(key);
    if (values?.length === 1 && /^[A-Za-z0-9_-]{1,80}$/.test(values[0])) query.set(key, values[0]);
  }
  const suffix = query.toString();
  return loginPathWithReturn(`/feed/events/${eventId}${suffix ? `?${suffix}` : ""}`);
}

/** Never carry a guest sheet across event navigation or into a member session. */
export function shouldShowGuestEventCheckout(
  authHydrated: boolean,
  route: ReturnType<typeof webEventPurchaseRoute>,
  eventId: string,
  guestEventId: string,
): boolean {
  return authHydrated && route === "guest" && !!eventId && guestEventId === eventId;
}

/** Keep duplicate-payment protection on the same event, not on a new event. */
export function shouldResumeEventPaymentCart(
  cart: { eventId: string; status: string; paymentIntentId?: string | null } | null | undefined,
  eventId: string,
): boolean {
  return !!cart && cart.eventId === eventId &&
    cart.status !== "completed" && cart.status !== "abandoned" &&
    (!!cart.paymentIntentId || cart.status === "paying");
}
