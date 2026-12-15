/**
 * The room seat cap on the server: people per Sneaky Lynk room, hosts
 * included, read from lynk_room_config through the lynk_room_seat_cap() RPC.
 * Every plan gets this room size. Rejects when the value can't be read, so
 * no function ever sizes or describes a room from a guessed number.
 */
type SeatCapClient = {
  rpc(name: "lynk_room_seat_cap"): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function readLynkRoomSeatCap(source: unknown): Promise<number> {
  const { data, error } = await (source as SeatCapClient).rpc("lynk_room_seat_cap");
  if (error || typeof data !== "number" || !Number.isSafeInteger(data) || data < 2) {
    throw new Error("Could not read the Sneaky Lynk seat limit");
  }
  return data;
}
