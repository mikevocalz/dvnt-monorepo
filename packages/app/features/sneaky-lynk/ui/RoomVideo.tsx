/**
 * The room's one video surface (native): a Fishjam conference camera stream,
 * ours or a remote peer's, rendered by `<RTCView>`.
 *
 * `objectFit="cover"` fills the tile with no bars and no stretch (fishjam
 * skill, rtcview.md). `objectFit="contain"` is the viewer's "Show whole
 * picture" choice; the bars it leaves are black. objectFit is always passed:
 * Android's native view defaults to aspect-fit and iOS to cover (see
 * tile-aspect.ts). Overlays are absolutely positioned siblings.
 */

import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { RTCView, type MediaStream } from "@fishjam-cloud/react-native-client";
import { videoObjectFit, type VideoObjectFit } from "./tile-aspect";

export const RoomVideo = memo(function RoomVideo({
  stream,
  mirror,
  objectFit = "cover",
  style,
}: {
  /** Camera `MediaStream` from `@fishjam-cloud/react-native-client`. */
  stream: unknown;
  mirror?: boolean;
  /** Cover unless the viewer chose the whole picture. */
  objectFit?: VideoObjectFit;
  style?: any;
}) {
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
});

const styles = StyleSheet.create({
  wholePicture: { backgroundColor: "#000000" },
});
