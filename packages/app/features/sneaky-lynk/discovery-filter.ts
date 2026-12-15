export const roomFormats = ["All rooms", "Video", "Audio"] as const;
export type RoomFormat = typeof roomFormats[number];

interface SearchableRoom {
  title?: string;
  topic?: string;
  hasVideo: boolean;
  host?: { displayName?: string; username?: string } | null;
}

export function filterDiscoveryRooms<T extends SearchableRoom>(
  rooms: readonly T[], search: string, format: RoomFormat,
): T[] {
  const query = search.trim().toLowerCase();
  return rooms.filter((room) => {
    if (format !== "All rooms" && room.hasVideo !== (format === "Video")) return false;
    return !query || [room.title, room.topic, room.host?.displayName, room.host?.username]
      .some((field) => field?.toLowerCase().includes(query));
  });
}
