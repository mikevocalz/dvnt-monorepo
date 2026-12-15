/**
 * Admission with one recovery pass for abandoned seats.
 *
 * A guest who closed the tab never leaves, and their `active` row keeps a
 * seat. When admission says the room is full, release seats whose heartbeat
 * has gone silent and try once more. If nothing was released, or the release
 * itself fails, the original refusal stands.
 */
export interface LynkAdmissionArgs {
  p_room_id: number;
  p_user_id: string;
  p_anonymous: boolean;
}

export async function admitWithSeatRecovery(
  db: any,
  args: LynkAdmissionArgs,
): Promise<{ data: any; error: any }> {
  return await withSeatRecovery(db, args.p_room_id, () => db.rpc("lynk_admit_member_atomic", args));
}

/**
 * An accepted admin/editor co-organizer's admission
 * (lynk_admit_event_cohost_atomic) gets the same recovery pass as any join.
 */
export async function admitEventCohostWithSeatRecovery(
  db: any,
  args: { p_room_id: number; p_user_id: string },
): Promise<{ data: any; error: any }> {
  return await withSeatRecovery(db, args.p_room_id, () => db.rpc("lynk_admit_event_cohost_atomic", args));
}

async function withSeatRecovery(
  db: any,
  roomId: number,
  admit: () => Promise<{ data: any; error: any }>,
): Promise<{ data: any; error: any }> {
  const first = await admit();
  if (first.error || first.data?.ok || first.data?.reason !== "room_full") return first;
  const { data: released, error: releaseError } = await db.rpc(
    "release_stale_lynk_seats",
    { p_room_id: roomId },
  );
  if (releaseError) {
    console.error("[lynk-seat-recovery] release failed:", releaseError.message);
    return first;
  }
  if (!Number.isInteger(released) || released <= 0) return first;
  return await admit();
}
