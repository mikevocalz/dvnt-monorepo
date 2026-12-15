/**
 * VideoTile (NATIVE) — renders, in priority order:
 *   1. `stream` (native MediaStream) → `RTCView`, for Lynk and call tiles.
 *   2. avatar fallback (rounded SQUARE).
 */

import { View, Text, Image } from "react-native";
// RTCView renders a native MediaStream; a video tile legitimately depends on the
// video lib (the calling feature's tile uses the same import).
import { RTCView, type MediaStream as NativeMediaStream } from "@fishjam-cloud/react-native-client";
import type { VideoTileProps } from "./VideoTile.types";

export function VideoTile({
  stream,
  mirror,
  objectFit = "cover",
  className,
  label,
  avatarUrl,
  isSpeaking,
}: VideoTileProps) {
  const ring = isSpeaking ? "border-2 border-[#3FDCFF]" : "border-0";

  return (
    <View className={`relative overflow-hidden rounded-2xl bg-black ${ring} ${className ?? ""}`}>
      {stream ? (
        <RTCView
          // Fishjam's RTCView reads `mediaStream` and hands its toURL() to the
          // native view as streamURL. A prop named `stream` is dropped, so the
          // view gets no streamURL and draws nothing.
          mediaStream={stream as unknown as NativeMediaStream}
          style={{ flex: 1 }}
          objectFit={objectFit}
          mirror={mirror}
        />
      ) : (
        <View className="absolute inset-0 items-center justify-center bg-[#0d0f17]">
          {avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              className="h-20 w-20 rounded-2xl"
              resizeMode="cover"
            />
          ) : (
            <View className="h-20 w-20 items-center justify-center rounded-2xl bg-[#1b1f2b]">
              <Text className="text-2xl font-semibold text-white/70">
                {(label ?? "?").slice(0, 1).toUpperCase()}
              </Text>
            </View>
          )}
        </View>
      )}

      {label ? (
        <View className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-0.5">
          <Text className="text-xs font-medium text-white">{label}</Text>
        </View>
      ) : null}
    </View>
  );
}
