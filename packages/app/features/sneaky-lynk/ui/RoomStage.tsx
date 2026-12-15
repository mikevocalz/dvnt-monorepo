/**
 * The app room's stage, laid out by the shared layout module
 * (room-layout.ts through room-stage-model.ts): Hosts, Speaker and Grid
 * views, pages of tiles with "People 1 to 8 of 50", and a decode list that
 * decides which tiles draw video. Everyone else is audio only.
 *
 * Every tile stays mounted under one parent while views, pages and sizes
 * change; only its box moves. Tiles off the current page are hidden, not
 * unmounted, so their RTCView and audio are never torn down by paging.
 * The screen owns the viewer's choices (room-view-store.ts) and passes them in.
 */
import { participantModeration } from "./moderation-permissions";
import React, { memo, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createSpeechHoldStore, type SpeechHoldState } from "../stores/speech-hold-store";
import { createMeasuredSizeStore, type MeasuredSizeState, type Size } from "../stores/measured-size-store";
import { createDisclosureStore, type DisclosureState } from "../stores/disclosure-store";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoTile, type VideoParticipant } from "./VideoGrid";
import { GAP, VIEW_LABELS, PIN_LIMIT, type LayoutOutput, type LayoutPlatform, type SimulcastLayer, type ViewName } from "./room-layout";
import { EMPTY_SPEECH, nextChipSpeaker, nextMainSpeaker, recentSpeakerIds, recordSpeech, type SpeechState } from "./speech-hold";
import {
  DEFAULT_VIEW_PREFS,
  buildStageModel,
  pageText,
  toPersonRole,
  videoIds,
  type StagePerson,
  type ViewPrefs,
} from "./room-stage-model";
import type { StableOrder } from "./room-order";

interface RoomStageProps {
  participants: VideoParticipant[];
  /** User ids the SDK's voice activity reports as talking. */
  activeSpeakers: Set<string>;
  isHost: boolean;
  hostUserId?: string | null;
  onParticipantPress?: (participant: VideoParticipant) => void;
  /** Usable stage height after header and controls; onLayout refines it. */
  stageHeight?: number;
  onShareWhenAlone?: () => void;
  hostOverlay?: React.ReactNode;
  /** The viewer's remembered view choices. */
  prefs?: ViewPrefs;
  hostDefault?: ViewName | null;
  isEvent?: boolean;
  page?: number;
  pins?: readonly string[];
  spotlight?: readonly string[];
  onPageChange?: (page: number) => void;
  onViewChange?: (view: ViewName) => void;
  /** Layer wanted per participant id that draws video; the rest are not drawn. */
  onVideoLayers?: (layers: Readonly<Record<string, SimulcastLayer>>) => void;
}

export const RoomStage = memo(function RoomStage(props: RoomStageProps) {
  return <RoomStageLayout {...props} />;
});

/** How often speech holds are re-read; they expire with time, not events. */
const SPEECH_TICK_MS = 250;
/** Row above the tiles for the View control: a 44 pt button and a 4 pt gap. */
const VIEW_BAR_HEIGHT = 48;
/** Smallest stage that keeps the View row: the row, a 44 pt page band and a 96 pt tile. */
const VIEW_BAR_MIN_STAGE = VIEW_BAR_HEIGHT + 52 + 96;

function useSpeechHold(speaking: ReadonlySet<string>, present: readonly string[], selfId: string, fallback: string | null) {
  const speechRef = useRef<SpeechState>(EMPTY_SPEECH);
  const holdStoreRef = useRef<StoreApi<SpeechHoldState> | null>(null);
  if (holdStoreRef.current === null) holdStoreRef.current = createSpeechHoldStore();
  const holdStore = holdStoreRef.current;
  const held = useStore(holdStore, (s) => s.held);
  const speakingKey = [...speaking].sort().join("|");
  const inputs = useRef({ present, selfId, fallback, speakingKey });
  inputs.current = { present, selfId, fallback, speakingKey };

  useEffect(() => {
    const step = () => {
      const now = Date.now();
      const current = inputs.current;
      speechRef.current = recordSpeech(speechRef.current, current.speakingKey ? current.speakingKey.split("|") : [], now);
      holdStore.getState().hold((previous) => {
        const main = nextMainSpeaker(previous.main, speechRef.current, now, { present: current.present, fallback: current.fallback, selfId: current.selfId });
        const chip = nextChipSpeaker(previous.chip, speechRef.current, now, { present: current.present, selfId: current.selfId });
        const recent = recentSpeakerIds(speechRef.current);
        const sameRecent = recent.length === previous.recent.length && recent.every((id, i) => id === previous.recent[i]);
        return main === previous.main && chip === previous.chip && sameRecent
          ? previous
          : { main, chip, recent: sameRecent ? previous.recent : recent };
      });
    };
    step();
    if (!speakingKey) return;
    const timer = setInterval(step, SPEECH_TICK_MS);
    // One more read after the last voice stops, so the 1 s quiet release lands.
    return () => { clearInterval(timer); setTimeout(step, SPEECH_TICK_MS * 5); };
  }, [speakingKey, holdStore]);

  return held;
}

function RoomStageLayout({
  participants,
  activeSpeakers,
  isHost,
  hostUserId,
  onParticipantPress,
  stageHeight = 0,
  onShareWhenAlone,
  hostOverlay,
  prefs = DEFAULT_VIEW_PREFS,
  hostDefault = null,
  isEvent = false,
  page = 0,
  pins = [],
  spotlight = [],
  onPageChange,
  onViewChange,
  onVideoLayers,
}: RoomStageProps) {
  const actor = participants.find((participant) => participant.isLocal);
  const selfId = actor?.id ?? "";
  // A tile opens for a moderator who can act on that person, and for anyone
  // when the person's camera is on, for "Show whole picture" (03-system 3).
  const canOpenActions = (participant: VideoParticipant) =>
    participant.isCameraOn ||
    participantModeration(actor?.role, actor?.id, participant.id, participant.role).mute;
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sizeStoreRef = useRef<StoreApi<MeasuredSizeState<Size | null>> | null>(null);
  if (sizeStoreRef.current === null) sizeStoreRef.current = createMeasuredSizeStore<Size | null>(null);
  const sizeStore = sizeStoreRef.current;
  const measured = useStore(sizeStore, (s) => s.size);
  const viewMenuStoreRef = useRef<StoreApi<DisclosureState> | null>(null);
  if (viewMenuStoreRef.current === null) viewMenuStoreRef.current = createDisclosureStore();
  const viewMenuOpen = useStore(viewMenuStoreRef.current, (s) => s.open);
  const { setOpen: setViewMenuOpen, toggle: toggleViewMenu } = viewMenuStoreRef.current.getState();
  const platform: LayoutPlatform = Math.min(screenWidth, screenHeight) >= 600 ? "tablet" : "phone";

  const people = useMemo<StagePerson[]>(
    () => participants.map((p, index) => ({
      id: p.id,
      role: hostUserId && p.id === hostUserId ? "host" : toPersonRole(p.role),
      hasVideo: p.isCameraOn,
      joinedAt: index,
      handRaisedAt: p.isHandRaised ? index : null,
    })),
    [participants, hostUserId],
  );
  const presentIds = useMemo(() => people.map((p) => p.id), [people]);
  const fallbackHost = people.find((p) => p.role === "host" && p.id !== selfId)?.id
    ?? people.find((p) => p.role === "co-host" && p.id !== selfId)?.id ?? null;
  const speakingIds = useMemo(
    () => new Set(participants.filter((p) => activeSpeakers.has(p.user.id) || activeSpeakers.has(p.id)).map((p) => p.id)),
    [participants, activeSpeakers],
  );
  const held = useSpeechHold(speakingIds, presentIds, selfId, fallbackHost);

  const sideInsets = (insets?.left || 0) + (insets?.right || 0);
  // The View control gets its own row above the tiles, so it never covers a
  // tile or the page band, however short the stage.
  // A stage too short for that row and a tile (only a landscape phone, and the
  // app is portrait-locked) keeps the tiles and the page band instead.
  const fullHeight = measured?.height ?? (stageHeight > 0 ? stageHeight : Math.max(0, screenHeight - 280));
  const viewBar = onViewChange && participants.length > 2 && fullHeight >= VIEW_BAR_MIN_STAGE ? VIEW_BAR_HEIGHT : 0;
  const stage = {
    width: Math.max(0, (measured?.width ?? screenWidth) - sideInsets),
    height: Math.max(0, fullHeight - viewBar),
  };
  const orderRef = useRef<StableOrder | null>(null);
  const viewRef = useRef<ViewName | null>(null);
  const model = buildStageModel({
    stage,
    people,
    selfId,
    prefs,
    hostDefault,
    isEvent,
    page,
    pins: pins.slice(-PIN_LIMIT[platform]),
    spotlight,
    platform,
    mainSpeakerId: held.main,
    chipSpeakerId: held.chip,
    recentSpeakers: held.recent,
    previousOrder: orderRef.current,
    previousView: viewRef.current,
  });
  orderRef.current = model.order;
  viewRef.current = model.view;
  const { layout, view } = model;
  const drawn = videoIds(layout, selfId);
  const boxes = new Map(layout.tiles.map((tile) => [tile.id, tile]));
  const strip = new Map(
    (layout.filmstrip?.items ?? []).flatMap((item) => (item.kind === "person" ? [[item.id, item] as const] : [])),
  );

  // Hand the decode list to the screen as one record, only when it changes.
  const layersKey = layout.decode.map((claim) => `${claim.id}:${claim.layer}`).join("|");
  const decodeRef = useRef(layout.decode);
  decodeRef.current = layout.decode;
  useEffect(() => {
    onVideoLayers?.(Object.fromEntries(decodeRef.current.map((claim) => [claim.id, claim.layer])));
  }, [layersKey, onVideoLayers]);

  // Keep the page inside the pages that exist.
  const pageCount = layout.pages?.count ?? 1;
  useEffect(() => {
    if (page > pageCount - 1) onPageChange?.(Math.max(0, pageCount - 1));
  }, [page, pageCount, onPageChange]);

  const pageLabel = layout.pages ? pageText(layout.pages, layout.mode) : null;
  useEffect(() => {
    // Android reads the live region; iOS needs one announcement per change.
    if (pageLabel && Platform?.OS === "ios") AccessibilityInfo?.announceForAccessibility?.(pageLabel);
  }, [pageLabel]);

  const byId = new Map(participants.map((p) => [p.id, p]));
  const film = layout.filmstrip;
  const empty = emptyText(layout);
  const offPage = layout.offPageSpeaker;
  const pages = layout.pages;

  return (
    <View
      testID="lynk-native-stage"
      onLayout={({ nativeEvent: { layout: box } }) => {
        const width = Math.round(box.width);
        const height = Math.round(box.height);
        sizeStore.getState().measure(width, height);
      }}
      style={[styles.root, { paddingLeft: insets?.left || 0, paddingRight: insets?.right || 0 }]}
    >
      {onViewChange && viewBar > 0 ? (
        <View style={[styles.viewControl, { width: stage.width }]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View: ${VIEW_LABELS[view]}`}
            accessibilityState={{ expanded: viewMenuOpen }}
            onPress={toggleViewMenu}
            style={styles.viewButton}
          >
            <Text style={styles.viewButtonText}>View: {VIEW_LABELS[view]}</Text>
          </Pressable>
          {viewMenuOpen ? (
            <View accessibilityRole="radiogroup" style={styles.viewMenu}>
              {(["stage", "speaker", "grid"] as const).map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityLabel={VIEW_LABELS[option]}
                  accessibilityState={{ checked: option === view }}
                  onPress={() => {
                    setViewMenuOpen(false);
                    onViewChange(option);
                  }}
                  style={styles.viewRow}
                >
                  <Text style={[styles.viewRowText, option === view ? styles.viewRowChecked : null]}>{VIEW_LABELS[option]}</Text>
                </Pressable>
              ))}
              {model.viewSource === "host" ? <Text style={styles.viewSubtitle}>The host chose this view</Text> : null}
            </View>
          ) : null}
        </View>
      ) : null}
      <View testID="lynk-native-participants" style={{ width: stage.width, height: stage.height }}>
        {participants.map((participant) => {
          const tile = boxes.get(participant.id);
          const stripItem = strip.get(participant.id);
          const box = tile
            ? { left: tile.x, top: tile.y, width: tile.width, height: tile.height }
            : stripItem && film
              ? {
                left: film.box.x + stripItem.x - film.first * (film.tile.width + GAP),
                top: film.box.y,
                width: film.tile.width,
                height: film.tile.height,
              }
              : null;
          // Layout tiles are the current page; filmstrip items show only inside the strip.
          const visible = !!box && (!!tile || (!!film && box.left >= film.box.x && box.left + box.width <= film.box.x + film.box.width));
          const videoState = tile?.video ?? stripItem?.video;
          const radius = tile?.radius === "xl" ? 24 : tile?.radius === "md" ? 12 : 16;
          const paused = participant.isCameraOn && !participant.isLocal &&
            (!drawn.has(participant.id) || videoState === "paused" || !!stripItem?.showsAvatar);
          return (
            <View
              key={participant.id}
              testID={`lynk-tile-${participant.id}`}
              pointerEvents={visible ? "auto" : "none"}
              accessibilityElementsHidden={!visible}
              importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
              style={[
                styles.tile,
                visible && box
                  ? { left: box.left, top: box.top, width: box.width, height: box.height, borderRadius: radius }
                  : styles.offPage,
              ]}
            >
              <VideoTile
                participant={participant}
                isSpeaking={speakingIds.has(participant.id)}
                tileWidth={visible && box ? box.width : 1}
                tileHeight={visible && box ? box.height : 1}
                isHost={isHost}
                videoPaused={paused}
                onPress={onParticipantPress && canOpenActions(participant) ? () => onParticipantPress(participant) : undefined}
              />
              {hostUserId && participant.id === hostUserId && hostOverlay ? (
                <View pointerEvents="none" style={styles.hostOverlay}>{hostOverlay}</View>
              ) : null}
            </View>
          );
        })}

        {offPage && onPageChange ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${speakerName(byId.get(offPage.id))} is speaking. Go to page ${offPage.page + 1}`}
            onPress={() => onPageChange(offPage.page)}
            style={styles.speakerChip}
          >
            <Text style={styles.speakerChipText} numberOfLines={1}>{speakerName(byId.get(offPage.id))} is speaking</Text>
          </Pressable>
        ) : null}

        {layout.pageBand && pages ? (
          <View testID="lynk-native-pages" style={[styles.pageBand, { top: layout.pageBand.y, width: layout.pageBand.width, height: layout.pageBand.height }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous page"
              accessibilityState={{ disabled: pages.current === 0 }}
              disabled={pages.current === 0}
              onPress={() => onPageChange?.(pages.current - 1)}
              style={[styles.pageButton, pages.current === 0 ? styles.disabled : null]}
            >
              <Text style={styles.pageGlyph}>‹</Text>
            </Pressable>
            <Text testID="lynk-native-page-text" accessibilityLiveRegion="polite" style={styles.pageText}>{pageLabel}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next page"
              accessibilityState={{ disabled: pages.current >= pages.count - 1 }}
              disabled={pages.current >= pages.count - 1}
              onPress={() => onPageChange?.(pages.current + 1)}
              style={[styles.pageButton, pages.current >= pages.count - 1 ? styles.disabled : null]}
            >
              <Text style={styles.pageGlyph}>›</Text>
            </Pressable>
          </View>
        ) : null}

        {empty ? (
          <View pointerEvents="box-none" style={styles.emptyWrap}>
            <Text style={styles.emptyTitle}>{empty}</Text>
            {onShareWhenAlone && layout.empty === "alone" ? (
              <Pressable onPress={onShareWhenAlone} accessibilityRole="button" style={styles.shareButton}>
                <Text style={styles.shareText}>Share link</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function speakerName(participant: VideoParticipant | undefined): string {
  const user = participant?.user;
  if (!user) return "Someone";
  if (user.isAnonymous) return user.anonLabel || "Someone";
  return user.displayName || user.username || "Someone";
}

/** Copy from 07-handoff section 4 for a stage with nobody else on it. */
export function emptyText(layout: Pick<LayoutOutput, "empty">): string | null {
  if (layout.empty === "alone") return "No one else is here yet";
  if (layout.empty === "no-video") return "No one else has a camera on";
  return null;
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, overflow: "hidden", alignItems: "center" },
  tile: { position: "absolute", overflow: "hidden" },
  offPage: { left: 0, top: 0, width: 1, height: 1, opacity: 0 },
  hostOverlay: { position: "absolute", left: 8, bottom: 8, zIndex: 20 },
  pageBand: { position: "absolute", left: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pageButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.3 },
  pageGlyph: { color: "#FFFFFF", fontSize: 24, lineHeight: 28 },
  pageText: { color: "rgba(255,255,255,0.52)", fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] },
  speakerChip: {
    position: "absolute", top: 8, alignSelf: "center", minHeight: 44, paddingHorizontal: 14, borderRadius: 22,
    justifyContent: "center", backgroundColor: "rgba(8,10,18,0.72)", borderLeftWidth: 2, borderLeftColor: "#379ED8", zIndex: 30,
  },
  speakerChipText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  emptyWrap: { position: "absolute", left: 0, right: 0, bottom: 16, alignItems: "center", gap: 8 },
  emptyTitle: { color: "rgba(255,255,255,0.72)", fontSize: 13, fontWeight: "600" },
  shareButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 10, backgroundColor: "#252631" },
  shareText: { color: "#fff", fontSize: 14, fontWeight: "600" },
  viewControl: { height: VIEW_BAR_HEIGHT, alignItems: "flex-end", zIndex: 40 },
  viewButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, borderRadius: 22, justifyContent: "center", backgroundColor: "rgba(8,10,18,0.72)" },
  viewButtonText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  viewMenu: { position: "absolute", top: 46, right: 0, borderRadius: 16, backgroundColor: "#0D1019", paddingVertical: 4, minWidth: 160 },
  viewRow: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
  viewRowText: { color: "#FFFFFF", fontSize: 15 },
  viewRowChecked: { color: "#379ED8", fontWeight: "700" },
  viewSubtitle: { color: "rgba(255,255,255,0.52)", fontSize: 12, paddingHorizontal: 16, paddingBottom: 8 },
});
