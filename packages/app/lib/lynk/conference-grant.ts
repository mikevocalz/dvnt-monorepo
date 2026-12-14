/** What video_join_room hands a client for a fishjam-webrtc Sneaky Lynk. */
export interface LynkConferenceGrant {
  /** Fishjam app id the server minted the peer under. */
  appId: string;
  /** Peer token, consumed by the provider's WebSocket handshake. */
  token: string;
  /** The peer the provider must assign us; anything else is refused. */
  peerId: string;
}
