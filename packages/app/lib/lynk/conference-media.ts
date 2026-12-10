/** Remote conference media per Fishjam peer, shared by the app room. */
export interface ConferencePeerMedia<S> {
  /** Camera stream, or null while the camera is off or paused. */
  video: S | null;
  /** The peer publishes an unpaused microphone track. */
  hasAudio: boolean;
  /** Fishjam voice activity (`useVAD`) says this peer is talking now. */
  speaking: boolean;
}
export type ConferenceMedia<S> = ReadonlyMap<string, ConferencePeerMedia<S>>;

/** The parts of an SDK `PeerWithTracks` this reads. */
export interface ConferencePeerLike<S> {
  id: string;
  cameraTrack?: { stream: S | null; metadata?: { paused?: boolean } } | null;
  microphoneTrack?: { stream: S | null; metadata?: { paused?: boolean } } | null;
}

/**
 * Media for every peer the roster authorizes, never our own peer. Returns the
 * previous Map when nothing changed: the SDK builds new peer arrays on every
 * render, and a new Map would re-render the whole room.
 */
export function snapshotConferenceMedia<S>(
  peers: readonly ConferencePeerLike<S>[],
  authorized: ReadonlySet<string>,
  selfPeerId: string,
  previous: ConferenceMedia<S>,
  /** Peer ids `useVAD` reports as speaking. */
  speaking: ReadonlySet<string> = new Set(),
): ConferenceMedia<S> {
  const next = new Map<string, ConferencePeerMedia<S>>();
  for (const peer of peers) {
    if (peer.id === selfPeerId || !authorized.has(peer.id)) continue;
    const camera = peer.cameraTrack;
    const mic = peer.microphoneTrack;
    const video = camera && !camera.metadata?.paused ? camera.stream ?? null : null;
    const hasAudio = !!mic?.stream && !mic.metadata?.paused;
    if (video || hasAudio) next.set(peer.id, { video, hasAudio, speaking: hasAudio && speaking.has(peer.id) });
  }
  const same = next.size === previous.size && [...next].every(([id, media]) => {
    const old = previous.get(id);
    return old?.video === media.video && old?.hasAudio === media.hasAudio && old?.speaking === media.speaking;
  });
  return same ? previous : next;
}
