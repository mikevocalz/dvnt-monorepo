/** Policy only. This is not connected to existing guest routes. Only pass
 * access and verification rows from trusted server-side lookups, never JSON
 * supplied by a browser or a provider's unauthenticated return URL.
 */
type EventAccess = {
  eventId: number;
  visibility: string;
  hidden: boolean;
  published: boolean;
  active: boolean;
  minimumAge: number;
};
type OrganizerOptIn = { eventId: number; enabled: boolean };
type VerifiedCheckout = {
  eventId: number;
  checkoutId: string;
  providerDecision: "approved" | "pending" | "declined";
  /** Lower bound validated by the verifier. Do not store a DOB for this decision. */
  verifiedAgeFloor: number;
  expiresAt: string;
};
type Outcome = "event-unavailable" | "guest-disabled" | "verify-age" | "verified-guest";

export function ageRestrictedGuestAdmission(
  event: EventAccess,
  config: OrganizerOptIn | null,
  checkoutId: string,
  proof: VerifiedCheckout | null,
  now: number,
): Outcome {
  if (
    event.visibility !== "public" || event.hidden !== false ||
    event.published !== true || event.active !== true ||
    !Number.isSafeInteger(event.eventId) || event.eventId < 1
  ) return "event-unavailable";
  if (config?.enabled !== true || config.eventId !== event.eventId) return "guest-disabled";
  const expires = Date.parse(proof?.expiresAt ?? "");
  if (
    !Number.isSafeInteger(event.minimumAge) || event.minimumAge < 18 ||
    !Number.isFinite(now) || !Number.isFinite(expires) || now >= expires ||
    !checkoutId || proof?.checkoutId !== checkoutId || proof.eventId !== event.eventId ||
    proof.providerDecision !== "approved" || !Number.isSafeInteger(proof.verifiedAgeFloor) ||
    proof.verifiedAgeFloor < event.minimumAge
  ) return "verify-age";
  return "verified-guest";
}
