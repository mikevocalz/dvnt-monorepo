/** A ticket-page link is navigation only. Never accept caller-provided paths. */
export const isEventDoorRoomId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);

export function decodeLynkEventDoor(row: unknown): { path: string; needsTicket: boolean; canShare: boolean } | null {
  if (!row || typeof row !== "object") return null;
  const { share_slug, needs_ticket, member_event_id } = row as {
    share_slug?: unknown; needs_ticket?: unknown; member_event_id?: unknown;
  };
  if (typeof needs_ticket !== "boolean") return null;
  if (typeof share_slug === "string" && /^[a-f0-9]{32}$/.test(share_slug)) {
    return { path: `/events/${share_slug}`, needsTicket: needs_ticket, canShare: true };
  }
  if (typeof member_event_id === "number" && Number.isSafeInteger(member_event_id) && member_event_id > 0) {
    return { path: `/feed/events/${member_event_id}`, needsTicket: needs_ticket, canShare: false };
  }
  return null;
}
