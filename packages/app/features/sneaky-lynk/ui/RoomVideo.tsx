/**
 * The room's one video surface (native): a Fishjam conference camera stream,
 * ours or a remote peer's, rendered by `<RTCView objectFit="cover">` so the
 * video fills its tile with no bars and no stretch (fishjam skill, rtcview.md).
 * Overlays are absolutely positioned siblings.
 */

import { memo } from "react";
import { StyleSheet } from "react-native";
import { RTCView, type MediaStream } from "@fishjam-cloud/react-native-client";

export const RoomVideo = memo(function RoomVideo({
  stream,
  mirror,
  style,
}: {
  /** Camera `MediaStream` from `@fishjam-cloud/react-native-client`. */
  stream: unknown;
  mirror?: boolean;
  style?: any;
}) {
  return (
    <RTCView
      mediaStream={stream as MediaStream}
      objectFit="cover"
      mirror={mirror}
      style={style ?? StyleSheet.absoluteFill}
    />
  );
});
