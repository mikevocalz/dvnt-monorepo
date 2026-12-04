import { parseBirthDate } from "./age-policy.ts";

/** Temporary event-scoped ticketing exception: it does not grant access
 * to the event feed, any gated content, private listings, or an account. */
export function allowsSpicyGuestTicketPurchase(event: { id: number; age_restriction?: string | null }): boolean {
  return event.id === 133 && event.age_restriction === "21+";
}

/** A declared birthday is an eligibility check, not proof of identity.
 * Compare on checkout day in UTC. Never return or persist the raw date. */
export function guestBirthdayError(birthday: unknown, restriction: unknown, now = new Date()) {
  if (typeof birthday !== "string" || !birthday.trim())
    return { code: "birthday_required", message: "Enter your birthday to continue as a guest." };
  const dob = parseBirthDate(birthday);
  if (!dob || !Number.isFinite(now.getTime()))
    return { code: "birthday_invalid", message: "Enter a valid birthday as MM/DD/YYYY." };
  const [y, m, d] = dob.split("-").map(Number);
  const age = now.getUTCFullYear()-y-Number(now.getUTCMonth()+1<m || (now.getUTCMonth()+1===m && now.getUTCDate()<d));
  if (age < 0 || age > 120)
    return { code: "birthday_invalid", message: "Enter a valid birthday as MM/DD/YYYY." };
  if (restriction == null || restriction === "none") return null;
  if (restriction !== "18+" && restriction !== "21+")
    return { code: "birthday_policy_unavailable", message: "We couldn’t check this event’s age requirement." };
  const minimum = restriction === "21+" ? 21 : 18;
  return age >= minimum ? null
    : { code: "birthday_age_restricted", message: `This event is ${minimum}+.` };
}
