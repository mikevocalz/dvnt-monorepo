type LabelledTile = { name: string; isLocal: boolean; isHost: boolean; isCoHost: boolean };

/** What a screen reader announces for a person's tile: who they are and their role in the room. */
export function tileLabel(tile: LabelledTile): string {
  const who = tile.isLocal && tile.name !== "You" ? `${tile.name} (you)` : tile.name;
  if (tile.isHost) return `${who}, host`;
  if (tile.isCoHost) return `${who}, co-host`;
  return who;
}
