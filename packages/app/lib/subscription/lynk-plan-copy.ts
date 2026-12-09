/**
 * Words for plan facts. The numbers always come from the plan catalogue
 * (plans.ts), so every screen says the same thing the server enforces.
 * Kept free of imports so plans.ts can build its bullets from it.
 */

/** "$15" or "$14.99". */
export function formatUsd(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** "Free" or "$15 a month". */
export function lynkPriceLabel(priceCents: number): string {
  return priceCents === 0 ? "Free" : `${formatUsd(priceCents)} a month`;
}

export function lynkPeopleLabel(maxParticipants: number): string {
  return `Up to ${maxParticipants} people per Lynk`;
}

/** `null` is how the catalogue and the server spell "no time limit". */
export function lynkDurationLabel(sessionMinutes: number | null): string {
  return sessionMinutes === null ? "No time limit" : `${sessionMinutes} minutes per Lynk`;
}
