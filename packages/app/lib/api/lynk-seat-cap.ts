/**
 * The room seat cap: the most seats any Sneaky Lynk room has, hosts included.
 * One server value, lynk_room_config.seat_cap, read through the
 * lynk_room_seat_cap() RPC (20261210180000_sneaky_lynk_event_seats.sql). The
 * same function sizes rooms, caps event tickets and holds the co-host seat on
 * the server, so the client never keeps its own copy of the number.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabase/client";

export const LYNK_ROOM_SEAT_CAP_QUERY_KEY = ["lynk-room-seat-cap"] as const;

/** Rejects when the value can't be read: a seat limit is never guessed. */
export async function fetchLynkRoomSeatCap(): Promise<number> {
  const { data, error } = await supabase.rpc("lynk_room_seat_cap");
  if (error || !Number.isSafeInteger(data) || (data as number) < 2) {
    throw new Error("Couldn't read the Sneaky Lynk seat limit");
  }
  return data as number;
}

export const lynkRoomSeatCapQuery = {
  queryKey: LYNK_ROOM_SEAT_CAP_QUERY_KEY,
  queryFn: fetchLynkRoomSeatCap,
  staleTime: 10 * 60_000,
} as const;

/** The cap for display. Undefined while it loads or when the read failed. */
export function useLynkRoomSeatCap(enabled = true): number | undefined {
  return useQuery({ ...lynkRoomSeatCapQuery, enabled }).data;
}
