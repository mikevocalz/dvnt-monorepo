/**
 * Whether a room entry is a return or a first arrival.
 *
 * A roster row with status "active" is NOT evidence that the member was ever
 * in the room: the host's row is written "active" when the room is created,
 * and an accepted co-host is activated before they connect. Calling that a
 * "Rejoin" tells a first-time creator they are resuming a session that never
 * existed.
 *
 * The truthful signal is `last_seen_at`. Only the presence heartbeat writes it,
 * and the heartbeat only runs once a client has been admitted and connected.
 *
 * NOT here (honest scope): admission. The join call stays authoritative; this
 * decides wording and nothing else. Identity (anonymous or not) is kept for
 * every active row, connected before or not, exactly as it was.
 */

export type RoomEntryIdentity =
  | { kind: "choice" }
  | {
      kind: "active";
      anonymous: boolean;
      anonLabel: string | null;
      /** True only when this member has connected to this room before. */
      resumable: boolean;
    };

/**
 * `recovering` is the room's own connection recovery in this page session: the
 * member was demonstrably connected moments ago, whatever presence has stored.
 */
export function isResumableEntry(identity: RoomEntryIdentity | undefined, recovering = false): boolean {
  return recovering || (identity?.kind === "active" && identity.resumable);
}
