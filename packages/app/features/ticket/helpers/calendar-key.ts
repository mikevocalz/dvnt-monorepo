/**
 * One calendar dedupe key per event, shared by the event page's Lynk card and
 * a ticket's "Calendar" action, so the same event is never added twice.
 * Tickets added before this key existed were stored under the ticket id; those
 * entries still count as added.
 */
export function calendarEventKey(eventId: string | number): string {
  return `event:${String(eventId)}`;
}

/** True when the event, or one of its legacy ticket keys, is already stored. */
export function isCalendarEventAdded(
  added: Readonly<Record<string, string>>,
  eventId: string | number,
  legacyKeys: readonly string[] = [],
): boolean {
  return [calendarEventKey(eventId), ...legacyKeys].some((key) => Boolean(added[key]));
}
