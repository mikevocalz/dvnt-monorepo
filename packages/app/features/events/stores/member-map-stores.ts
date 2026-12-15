import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Per-instance stores for the member map (native `member-map.tsx`, web
 * `member-map.web.tsx`) and its markers. The map can be open on more than one
 * screen of a native stack, and every marker, avatar and icon loader renders
 * many times at once, so each mounted component creates its own store.
 */

/** Native map: the 1s clock and the loaded marker bitmaps. */
export interface MemberMapState<Icon> {
  now: number;
  icons: Record<string, Icon>;
  setNow: (v: number) => void;
  /** Add, replace or (with null) drop one marker bitmap; unchanged input keeps the same record. */
  registerIcon: (id: string, icon: Icon | null) => void;
}

export function createMemberMapStore<Icon>(initialNow: number): StoreApi<MemberMapState<Icon>> {
  return createStore<MemberMapState<Icon>>()((set) => ({
    now: initialNow,
    icons: {},
    setNow: (v) => set({ now: v }),
    registerIcon: (id, icon) =>
      set((s) => {
        if (s.icons[id] === icon || (!s.icons[id] && !icon)) return s;
        const next = { ...s.icons };
        if (icon) next[id] = icon;
        else delete next[id];
        return { icons: next };
      }),
  }));
}

/** Web map content: the settings disclosure and the 1s clock. */
export interface MemberMapWebState {
  settingsOpen: boolean;
  now: number;
  setSettingsOpen: (v: boolean) => void;
  setNow: (v: number) => void;
}

export function createMemberMapWebStore(initialNow: number): StoreApi<MemberMapWebState> {
  return createStore<MemberMapWebState>()((set) => ({
    settingsOpen: false,
    now: initialNow,
    setSettingsOpen: (v) => set({ settingsOpen: v }),
    setNow: (v) => set({ now: v }),
  }));
}

/** Member clustering on either map: the zoom members are clustered at and the open cluster chooser. */
export interface MapClusterState {
  zoom: number;
  selectedIds: string[];
  setZoom: (v: number) => void;
  setSelectedIds: (v: string[]) => void;
  /** Drop selected ids that are no longer live members; keeps the same array when nothing changed. */
  pruneSelectedIds: (liveIds: ReadonlySet<string>) => void;
}

export function createMapClusterStore(initialZoom: number): StoreApi<MapClusterState> {
  return createStore<MapClusterState>()((set) => ({
    zoom: initialZoom,
    selectedIds: [],
    setZoom: (v) => set({ zoom: v }),
    setSelectedIds: (v) => set({ selectedIds: v }),
    pruneSelectedIds: (liveIds) =>
      set((s) => {
        const live = s.selectedIds.filter((id) => liveIds.has(id));
        return live.length === s.selectedIds.length ? s : { selectedIds: live };
      }),
  }));
}

/** A rendered marker image source (rounded native icon or cluster icon), null while it loads. */
export interface MapIconSourceState {
  source: string | null;
  setSource: (v: string | null) => void;
}

export function createMapIconSourceStore(): StoreApi<MapIconSourceState> {
  return createStore<MapIconSourceState>()((set) => ({
    source: null,
    setSource: (v) => set({ source: v }),
  }));
}

/** Native avatar: once the image fails it stays on the initials fallback. */
export interface MapAvatarState {
  failed: boolean;
  setFailed: (v: boolean) => void;
}

export function createMapAvatarStore(): StoreApi<MapAvatarState> {
  return createStore<MapAvatarState>()((set) => ({
    failed: false,
    setFailed: (v) => set({ failed: v }),
  }));
}

/** Web avatar and marker image: remembers which source failed, so a new source is tried again. */
export interface FailedImageSourceState {
  failedSource: string | null;
  setFailedSource: (v: string | null) => void;
}

export function createFailedImageSourceStore(): StoreApi<FailedImageSourceState> {
  return createStore<FailedImageSourceState>()((set) => ({
    failedSource: null,
    setFailedSource: (v) => set({ failedSource: v }),
  }));
}

/** Web rounded marker: the overlay element its button is portalled into, plus the failed image source. */
export interface RoundedMapMarkerState extends FailedImageSourceState {
  container: HTMLDivElement | null;
  setContainer: (v: HTMLDivElement | null) => void;
}

export function createRoundedMapMarkerStore(): StoreApi<RoundedMapMarkerState> {
  return createStore<RoundedMapMarkerState>()((set) => ({
    container: null,
    failedSource: null,
    setContainer: (v) => set({ container: v }),
    setFailedSource: (v) => set({ failedSource: v }),
  }));
}
