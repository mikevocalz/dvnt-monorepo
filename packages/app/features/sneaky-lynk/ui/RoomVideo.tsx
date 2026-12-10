/**
 * The room's ONE media surface (native).
 *
 * One source per tile:
 *   - `stream` — conference rooms (fishjam-webrtc): a camera `MediaStream`,
 *     ours or a remote peer's → `<RTCView objectFit="cover">`, so the video
 *     fills the tile with no bars and no stretch (fishjam skill, rtcview.md).
 *     `objectFit="contain"` is the viewer's "Show whole picture" choice; the
 *     bars it leaves are black. objectFit is always passed: Android's native
 *     view defaults to aspect-fit and iOS to cover (see tile-aspect.ts).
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
import { StyleSheet, View } from "react-native";
import { videoObjectFit, type VideoObjectFit } from "./tile-aspect";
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
  objectFit = "cover",
  style,
}: {
  /** Conference camera stream (own or remote). */
  stream?: unknown;
  /** Remote participant's live broadcast. */
  broadcast?: unknown;
  /** Local capture track (own tile). */
  camera?: CameraTrack | null;
  mirror?: boolean;
  /** Conference video only. Cover unless the viewer chose the whole picture. */
  objectFit?: VideoObjectFit;
  style?: any;
}) {
  if (stream) {
    const fit = videoObjectFit(objectFit === "contain");
    // One wrapper in both fits, so switching fit never remounts the video.
    // The black bars come from the wrapper. The native video view keeps no
    // background of its own: on Android it hosts a SurfaceView, drawn through
    // a hole in the window, and a background set on it covers the picture.
    // The device pass checks both platforms (DEVICES.md W2-13).
    return (
      <View style={[style ?? StyleSheet.absoluteFill, fit === "contain" ? styles.wholePicture : null]}>
        <RTCView
          mediaStream={stream as MediaStream}
          objectFit={fit}
          mirror={mirror}
          style={StyleSheet.absoluteFill}
        />
      </View>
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

const styles = StyleSheet.create({
  wholePicture: { backgroundColor: "#000000" },
});
