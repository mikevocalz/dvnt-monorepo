/**
 * The room's ONE media surface (native).
 *
 * One source per tile:
 *   - `stream` — conference rooms (fishjam-webrtc): a camera `MediaStream`,
 *     ours or a remote peer's → `<RTCView objectFit="cover">`, so the video
 *     fills the tile with no bars and no stretch (fishjam skill, rtcview.md).
 *   - `camera`  — MoQ rooms: our own capture track → `<PublisherView>`.
 *   - `broadcast` — MoQ rooms: a remote participant's `BroadcastInfo` → `<VideoView>`.
 *
 * In the room stage, playback is owned by RoomVideoPlaybackProvider so a
 * promotion can move a native view without restarting audio/video. Standalone
 * consumers retain mount/unmount ownership.
 */

import { memo, useEffect } from "react";
import { useRoomVideoPlayback } from "./RoomVideoPlayback";
import { nativePlaybackKey } from "./native-playback-key";
import { StyleSheet } from "react-native";
import { RTCView, type MediaStream } from "@fishjam-cloud/react-native-client";
import {
  VideoView,
  PublisherView,
  useVideoPlayer,
  type BroadcastInfo,
  type CameraTrack,
} from "react-native-moq";

function OwnedRemoteVideo({
  broadcast,
  style,
}: {
  broadcast: BroadcastInfo;
  style?: any;
}) {
  const players = useRoomVideoPlayback();
  if (players === null) {
    return (
      <RemoteVideo
        key={nativePlaybackKey(broadcast)}
        broadcast={broadcast}
        style={style}
      />
    );
  }
  const player = players.get(nativePlaybackKey(broadcast));
  return player ? (
    <VideoView player={player} style={style ?? StyleSheet.absoluteFill} />
  ) : null;
}

function RemoteVideo({
  broadcast,
  style,
}: {
  broadcast: BroadcastInfo;
  style?: any;
}) {
  const player = useVideoPlayer(broadcast);

  useEffect(() => {
    player.play();
    return () => player.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broadcast.path]);

  // VideoView takes no children — the Android native view is not a ViewGroup.
  // Every overlay in this room is already an absolutely-positioned sibling.
  return <VideoView player={player} style={style ?? StyleSheet.absoluteFill} />;
}

export const RoomVideo = memo(function RoomVideo({
  stream,
  broadcast,
  camera,
  mirror,
  style,
}: {
  /** Conference camera stream (own or remote). */
  stream?: unknown;
  /** Remote participant's live broadcast. */
  broadcast?: unknown;
  /** Local capture track (own tile). */
  camera?: CameraTrack | null;
  mirror?: boolean;
  style?: any;
}) {
  if (stream) {
    return (
      <RTCView
        mediaStream={stream as MediaStream}
        objectFit="cover"
        mirror={mirror}
        style={style ?? StyleSheet.absoluteFill}
      />
    );
  }
  if (camera) {
    // PublisherView has no `mirror` prop (RTCView did) — it is a plain RN view,
    // so a scaleX flip on the style is the whole feature.
    return (
      <PublisherView
        camera={camera}
        style={[
          style ?? StyleSheet.absoluteFill,
          mirror ? { transform: [{ scaleX: -1 }] } : null,
        ]}
      />
    );
  }
  if (broadcast) {
    return <OwnedRemoteVideo broadcast={broadcast as BroadcastInfo} style={style} />;
  }
  return null;
});
