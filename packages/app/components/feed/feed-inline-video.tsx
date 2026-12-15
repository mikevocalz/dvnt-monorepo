import { useEffect, useMemo } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { VideoView, useVideoPlayer } from "expo-video";
import { Volume2, VolumeX } from "lucide-react-native";
import { createStore, useStore } from "zustand";
import { feedAudio, syncFeedPlayer } from "./native-feed-playback";

/** Route focus alone does not change when the application backgrounds. */
export function useFeedPlaybackEnabled() {
  const focused = useIsFocused();
  const store = useMemo(
    () => createStore<{ foreground: boolean }>()(() => ({ foreground: AppState.currentState === "active" })),
    [],
  );
  const foreground = useStore(store, (s) => s.foreground);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      store.setState({ foreground: state === "active" }),
    );
    return () => sub.remove();
  }, [store]);
  return focused && foreground;
}

/** Mount only for a visible video, never for every pre-rendered carousel slide. */
export function FeedInlineVideo({
  uri,
  isPlaying,
}: {
  uri: string;
  isPlaying: boolean;
}) {
  const enabled = useFeedPlaybackEnabled();
  const store = useMemo(() => createStore<{ muted: boolean }>()(() => ({ muted: true })), []);
  const muted = useStore(store, (s) => s.muted);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = "mixWithOthers";
  });
  // Keep the button honest when another tile takes sound ownership.
  useEffect(() => {
    const subscription = player.addListener("mutedChange", ({ muted: next }) =>
      store.setState({ muted: next }),
    );
    return () => subscription.remove();
  }, [player, store]);
  useEffect(() => {
    try {
      syncFeedPlayer(player, enabled && isPlaying, muted);
    } catch {
      /* Released player. */
    }
    return () => {
      feedAudio.release(player);
      try {
        player.pause();
      } catch {
        /* useVideoPlayer owns release. */
      }
    };
  }, [player, enabled, isPlaying, muted]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          nativeControls={false}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={muted ? "Unmute video" : "Mute video"}
        hitSlop={10}
        onPress={(event) => {
          event.stopPropagation();
          store.setState((s) => ({ muted: !s.muted }));
        }}
        style={{
          position: "absolute",
          top: 56,
          right: 12,
          padding: 8,
          borderRadius: 20,
          backgroundColor: "rgba(0,0,0,0.55)",
          zIndex: 60,
        }}
      >
        {muted ? (
          <VolumeX size={16} color="#fff" />
        ) : (
          <Volume2 size={16} color="#fff" />
        )}
      </Pressable>
    </View>
  );
}
