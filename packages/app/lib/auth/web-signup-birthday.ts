import { validateDateOfBirth } from "../utils/age-verification.ts";

/** US date entry is the web UI; the auth API still receives strict ISO dates. */
export function normalizeWebBirthday(input: string): string | null {
  const value = input.trim();
  let iso: string;
  const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (usDate) {
    const [, month, day, year] = usDate;
    iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  } else if (/^(?:19|20)\d{6}$/.test(value)) {
    // Also accept the unambiguous year-first paste the old UI suggested.
    iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`;
  } else if (/^\d{8}$/.test(value)) {
    iso = `${value.slice(4)}-${value.slice(0, 2)}-${value.slice(2, 4)}`;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    iso = value;
  } else {
    return null;
  }
  return iso;
}

export function webSignupBirthday(input: string, now = new Date()):
  { iso: string; error: null } | { iso: null; error: string } {
  const iso = normalizeWebBirthday(input);
  if (!iso) return { iso: null, error: "Enter your birthday as MM/DD/YYYY." };
  const result = validateDateOfBirth(iso, now);
  if (!result.isValid) {
    return { iso: null, error: result.age === null ? "Enter a valid birthday as MM/DD/YYYY." : (result.errorMessage ?? "Enter a valid birthday.") };
  }
  return { iso, error: null };
}
