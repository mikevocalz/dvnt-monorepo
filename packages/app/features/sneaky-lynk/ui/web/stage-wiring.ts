/**
 * Pure glue between the web room screen, the layout module and the Fishjam
 * web SDK. No React and no SDK import, so `node --test` can run it.
 *
 * The stage keys people by tile key (the roster user id, or "local" for you);
 * Fishjam keys them by peer id. These helpers translate in both directions.
 */
import type { SimulcastLayer } from "../room-layout.ts";
import { toPersonRole, type StagePerson } from "../room-stage-model.ts";

/** Names of the SDK's `Variant` members, so the SDK enum is looked up by name. */
export type VariantName = "VARIANT_LOW" | "VARIANT_MEDIUM" | "VARIANT_HIGH";

const VARIANT_BY_LAYER: Readonly<Record<SimulcastLayer, VariantName>> = {
  low: "VARIANT_LOW",
  medium: "VARIANT_MEDIUM",
  high: "VARIANT_HIGH",
};

export function variantForLayer(layer: SimulcastLayer): VariantName {
  return VARIANT_BY_LAYER[layer];
}

/** What the stage needs from a tile to place it. */
export interface StageTileFacts {
  readonly key: string;
  readonly isHost: boolean;
  readonly isCoHost: boolean;
  readonly isCameraOn: boolean;
  readonly isHandRaised?: boolean;
}

/** Tiles in roster order become layout people; the index stands in for join time. */
export function tilesToPeople(tiles: readonly StageTileFacts[]): StagePerson[] {
  return tiles.map((tile, index) => ({
    id: tile.key,
    role: toPersonRole(tile.isHost ? "host" : tile.isCoHost ? "co-host" : "guest"),
    hasVideo: tile.isCameraOn,
    joinedAt: index,
    handRaisedAt: tile.isHandRaised ? index : null,
  }));
}

/**
 * Tile keys whose Fishjam peer is speaking, sorted. `peers` maps tile key to
 * peer id; tiles without a peer id (not connected yet) are never speaking.
 */
export function speakingTileKeys(
  vad: Readonly<Record<string, boolean>>,
  peers: Iterable<readonly [tileKey: string, peerId: string | null | undefined]>,
): string[] {
  const keys: string[] = [];
  for (const [key, peerId] of peers) {
    if (peerId && vad[peerId] === true) keys.push(key);
  }
  return keys.sort();
}

/**
 * The receive plan the conference applies: one line per remote peer,
 * "peerId=VARIANT_HIGH", sorted, so it can be compared and passed as a string
 * prop without re-running effects on every render.
 */
export function encodeQualityPlan(
  requests: ReadonlyArray<{ readonly id: string; readonly layer: SimulcastLayer }>,
  peerOf: (tileKey: string) => string | null | undefined,
): string {
  const lines: string[] = [];
  for (const { id, layer } of requests) {
    const peerId = peerOf(id);
    if (peerId) lines.push(`${peerId}=${variantForLayer(layer)}`);
  }
  return lines.sort().join("\n");
}

const VARIANT_NAMES = new Set<string>(Object.values(VARIANT_BY_LAYER));

export function decodeQualityPlan(plan: string): Map<string, VariantName> {
  const out = new Map<string, VariantName>();
  for (const line of plan.split("\n")) {
    const at = line.lastIndexOf("=");
    if (at <= 0) continue;
    const name = line.slice(at + 1);
    if (VARIANT_NAMES.has(name)) out.set(line.slice(0, at), name as VariantName);
  }
  return out;
}

/**
 * The layer a remote camera track should be asked for. Peers the plan leaves
 * out get the low layer: the SDK has no per-track unsubscribe, so the
 * cheapest layer is the closest it gets to "no video" for a tile not drawn.
 */
export function variantForPeer(plan: ReadonlyMap<string, VariantName>, peerId: string): VariantName {
  return plan.get(peerId) ?? "VARIANT_LOW";
}

/** Keys of the people speaking now, other than you, in a stable order. */
export function speakingIds(
  tiles: ReadonlyArray<{ readonly key: string; readonly isSpeaking?: boolean }>,
  selfKey: string,
): string[] {
  return tiles.filter((tile) => tile.isSpeaking && tile.key !== selfKey).map((tile) => tile.key).sort();
}
