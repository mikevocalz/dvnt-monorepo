/**
 * One-event iCalendar files for the web "Add to calendar" actions. Pure: the
 * download itself lives in download-ics.web.ts.
 */

const DEFAULT_EVENT_DURATION_MS = 3 * 60 * 60 * 1000;

export interface IcsEvent {
  /** Stable per event or ticket, so a second download updates the same entry. */
  uid: string;
  title: string;
  startsAt: string | null | undefined;
  endsAt?: string | null;
  location?: string | null;
  description?: string | null;
  url?: string | null;
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

/** RFC 5545 TEXT escaping: a value can never start a new line or property. */
const text = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

export function buildIcs(event: IcsEvent, now: Date = new Date()): string | null {
  const start = new Date(event.startsAt ?? "");
  if (!Number.isFinite(start.getTime())) return null;
  const parsedEnd = new Date(event.endsAt ?? "");
  const end = Number.isFinite(parsedEnd.getTime()) && parsedEnd > start
    ? parsedEnd : new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DVNT//Event//EN",
    "BEGIN:VEVENT",
    `UID:${text(event.uid)}`,
    `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(start)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:${text(event.title)}`,
    event.location ? `LOCATION:${text(event.location)}` : "",
    event.description ? `DESCRIPTION:${text(event.description)}` : "",
    event.url ? `URL:${event.url.replace(/\s/g, "")}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
}

export function icsFileName(title: string): string {
  const base = title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `${base || "event"}.ics`;
}
