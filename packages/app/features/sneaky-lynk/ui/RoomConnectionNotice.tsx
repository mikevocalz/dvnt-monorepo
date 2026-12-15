import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createRoomConnectionNoticeStore, type RoomConnectionNoticeState } from "../stores/room-connection-notice-store";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Radio, RotateCcw, WifiOff } from "lucide-react-native";

/** A connection state is actionable, never a screen that traps someone inside. */
export function RoomConnectionNotice({
  status,
  admitted,
  exhausted = false,
  onRetry,
  onLeave,
}: {
  status: string;
  admitted: boolean;
  exhausted?: boolean;
  /** The room's own join retry. Rejoin reuses it once automatic reconnects stop. */
  onRetry?: () => Promise<boolean>;
  onLeave?: () => void;
}) {
  const noticeStoreRef = useRef<StoreApi<RoomConnectionNoticeState> | null>(null);
  if (noticeStoreRef.current === null) noticeStoreRef.current = createRoomConnectionNoticeStore();
  const retrying = useStore(noticeStoreRef.current, (s) => s.retrying);
  const takingLonger = useStore(noticeStoreRef.current, (s) => s.takingLonger);
  const { setRetrying, setTakingLonger } = noticeStoreRef.current.getState();
  const inFlight = useRef(false);
  useEffect(() => {
    setTakingLonger(false);
    if (status !== "connecting") return;
    const timer = setTimeout(() => setTakingLonger(true), 12_000);
    return () => clearTimeout(timer);
  }, [status, setTakingLonger]);

  if (status === "connected") return null;
  const waiting = !exhausted && (status === "connecting" || status === "reconnecting" || (admitted && status === "disconnected"));
  const title = exhausted ? "Connection lost" : admitted ? "Reconnecting to your Lynk" : waiting ? "Joining your Lynk" : "Couldn't connect";
  const body = exhausted
    ? onRetry
      ? "Automatic reconnect attempts have stopped. Rejoin to get back in, or go back to Lynks."
      : "Automatic reconnect attempts have stopped. You can leave below and open this Lynk again."
    : admitted
      ? "Audio and video may be interrupted. Check your connection; we're trying again. Your device controls stay available."
      : takingLonger
        ? "This is taking longer than usual. Check your connection. You can leave at any time."
        : waiting
          ? "Connecting to the room. Your camera and microphone choices will be applied when you join."
          : "Check your connection, then try again. You can also leave below.";

  // The ref blocks a second tap that lands before React re-renders the busy state.
  const retry = () => {
    if (!onRetry || inFlight.current) return;
    inFlight.current = true;
    setRetrying(true);
    void onRetry().catch(() => false).finally(() => { inFlight.current = false; setRetrying(false); });
  };

  return (
    <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 12, marginBottom: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: "rgba(245,197,24,0.22)", backgroundColor: "rgba(245,197,24,0.06)", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {waiting || retrying ? <ActivityIndicator color="#F5C518" /> : <WifiOff size={19} color="#F5C518" />}
        <Text style={{ flex: 1, color: "#fff", fontSize: 15, fontWeight: "600" }}>{title}</Text>
      </View>
      <Text style={{ color: "#C5C7D1", fontSize: 13, lineHeight: 19 }}>{body}</Text>
      {exhausted && onRetry ? (
        <View style={{ gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Rejoin this Lynk"
            accessibilityState={{ disabled: retrying, busy: retrying }}
            disabled={retrying}
            onPress={retry}
            style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#379ED8", borderRadius: 8, opacity: pressed || retrying ? 0.65 : 1 })}
          >
            <RotateCcw size={17} color="#06070D" />
            <Text style={{ color: "#06070D", fontSize: 14, fontWeight: "700" }}>{retrying ? "Rejoining…" : "Rejoin"}</Text>
          </Pressable>
          {onLeave ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Lynks"
              onPress={onLeave}
              style={({ pressed }) => ({ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "rgba(255,255,255,0.08)", opacity: pressed ? 0.65 : 1 })}
            >
              <Text style={{ color: "#E5E7EB", fontSize: 14, fontWeight: "600" }}>Back to Lynks</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {!exhausted && !admitted && !waiting && onRetry ? <Pressable accessibilityRole="button" accessibilityLabel="Retry joining this Lynk" accessibilityState={{ disabled: retrying, busy: retrying }} disabled={retrying} onPress={retry} style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 8, opacity: pressed || retrying ? 0.65 : 1 })}>
        <Radio size={17} color="#379ED8" />
        <Text style={{ color: "#379ED8", fontSize: 13, fontWeight: "700" }}>{retrying ? "Trying again…" : "Try again"}</Text>
      </Pressable> : null}
    </View>
  );
}
