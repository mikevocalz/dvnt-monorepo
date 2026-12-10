/**
 * The app room's stage with the viewer's stored choices and the conference's
 * receive-layer requests attached. RoomStage stays prop-driven for its tests;
 * this is the one place the app room reads the view store.
 */
import React, { useCallback, useEffect } from "react";
import { RoomStage } from "./RoomStage";
import type { VideoParticipant } from "./VideoGrid";
import type { SimulcastLayer, ViewName } from "./room-layout";
import { useRoomViewStore, useViewPrefs } from "../stores/room-view-store";
import { useLynkConferenceStore } from "@dvnt/app/lib/lynk/useLynkConference.native";

type Props = Omit<
  React.ComponentProps<typeof RoomStage>,
  "prefs" | "page" | "pins" | "onPageChange" | "onViewChange" | "onVideoLayers"
> & {
  /** Signed-in user the choices are remembered for. */
  viewerId: string | null | undefined;
  roomId: string;
};

export function ConnectedRoomStage({ viewerId, roomId, participants, ...rest }: Props) {
  const prefs = useViewPrefs(viewerId);
  const page = useRoomViewStore((s) => s.page);
  const pins = useRoomViewStore((s) => s.pins);
  const setPage = useRoomViewStore((s) => s.setPage);
  const setView = useRoomViewStore((s) => s.setView);

  // Page and pins belong to one Lynk.
  useEffect(() => {
    useRoomViewStore.getState().resetRoom();
    return () => useRoomViewStore.getState().resetRoom();
  }, [roomId]);

  const onViewChange = useCallback((view: ViewName) => {
    if (viewerId) setView(viewerId, view);
  }, [setView, viewerId]);

  // Participant ids to Fishjam peer ids, so the conference can ask for each
  // drawn camera's layer and the low layer for the rest.
  const peerKey = participants.map((p) => `${p.id}=${p.rtcPeerId ?? ""}`).join("|");
  const onVideoLayers = useCallback((layers: Readonly<Record<string, SimulcastLayer>>) => {
    const byPeer: Record<string, SimulcastLayer> = {};
    for (const pair of peerKey.split("|")) {
      const [id, peerId] = pair.split("=");
      if (id && peerId && layers[id]) byPeer[peerId] = layers[id];
    }
    useLynkConferenceStore.getState().patch({ videoLayers: byPeer });
  }, [peerKey]);

  return (
    <RoomStage
      {...rest}
      participants={participants}
      prefs={prefs}
      page={page}
      pins={pins}
      onPageChange={setPage}
      onViewChange={viewerId ? onViewChange : undefined}
      onVideoLayers={onVideoLayers}
    />
  );
}
