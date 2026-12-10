import { calculateAge } from "../utils/age-verification";

/** Short-lived eligibility input only, not a profile field or proof of ID. */
export function parseGuestBirthday(input: string, today = new Date()):
  { ok: true; value: string } | { ok: false; message: string } {
  const clean = input.trim();
  if (!clean) return { ok: false, message: "Enter your birthday to continue as a guest." };

  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
  let iso = "";
  if (us) {
    const [, month, day, year] = us;
    iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  } else if (/^\d{8}$/.test(clean)) {
    // The mobile numeric keyboard may not have a slash.
    iso = `${clean.slice(4)}-${clean.slice(0, 2)}-${clean.slice(2, 4)}`;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    iso = clean; // Browser autofill can supply ISO.
  }

  const age = calculateAge(iso, today);
  if (age === null || age < 0 || age > 120)
    return { ok: false, message: "Enter a valid birthday as MM/DD/YYYY." };
  return { ok: true, value: iso };
}

export function isGuestBirthdayFieldError(code: unknown): boolean {
  return code === "birthday_required" || code === "birthday_invalid" || code === "birthday_age_restricted";
}
