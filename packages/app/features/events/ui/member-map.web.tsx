"use client";
import { nearbyEventPins } from "./nearby-event-pins";
import { getGoogleMapsPublicKey } from "@dvnt/ui/google-maps-public-config";

import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { APIProvider, Map, useApiLoadingStatus, APILoadingStatus, useMap } from "@vis.gl/react-google-maps";
import { clusterMapMembers } from "./member-map-clusters";
import { RoundedMapMarker } from "./rounded-map-marker.web";
import {
  createFailedImageSourceStore,
  createMapClusterStore,
  createMemberMapWebStore,
  type FailedImageSourceState,
  type MapClusterState,
  type MemberMapWebState,
} from "../stores/member-map-stores";
import { useRouter } from "solito/navigation";
import { useEventsLocationStore } from "@dvnt/app/lib/stores/events-location-store";
import { savedMapArea } from "./member-map-area";
import { MapSharingConsent } from "../map-sharing-consent.web";
import { LocationControls } from "@dvnt/app/features/settings/ui/LocationControls";
import { useLocationSettings, useMemberMapPresence, useNearbyMembers } from "@dvnt/app/lib/hooks/use-member-map";
import { mapAvatarUrl, mapMemberInitials, mapMemberProfilePath, visibleMapMembers, type MapMember } from "./member-map-render-policy";

import type { EventMapPin } from "@dvnt/app/lib/events/event-map";

type UnifiedMapProps = { eventPins?: EventMapPin[]; selectedEventId?: string | null; onSelectEvent?: (id: string | null) => void; onOpenEvent?: (id: string) => void };
export default function MemberMap(props: UnifiedMapProps = {}) {
  const key = getGoogleMapsPublicKey();
  if (!key) return (
    <section aria-label="Events and people map" className="p-4 space-y-4">
      <p role="status">The map is unavailable on this device. Event details remain available in the list. No location is collected here.</p>
      <LocationControls allowSharing={false} />
    </section>
  );
  return <APIProvider apiKey={key}><MemberMapContent {...props} /></APIProvider>;
}

function MemberMapContent({ eventPins = [], selectedEventId, onSelectEvent, onOpenEvent }: UnifiedMapProps) {
  const status = useApiLoadingStatus();
  const ready = status === APILoadingStatus.LOADED;
  const { sharing, enabled } = useLocationSettings();
  const storeRef = useRef<StoreApi<MemberMapWebState> | null>(null);
  if (storeRef.current === null) storeRef.current = createMemberMapWebStore(Date.now());
  const settingsOpen = useStore(storeRef.current, (state) => state.settingsOpen);
  const now = useStore(storeRef.current, (state) => state.now);
  const { setSettingsOpen, setNow } = storeRef.current.getState();
  const savedCity = useEventsLocationStore((state) => state.activeCity);
  const savedArea = savedMapArea(savedCity);
  const presence = useMemberMapPresence(ready);
  const nearby = useNearbyMembers(ready);
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Fail closed on opt-out, expired viewer lease or any refresh error. Server
  // also enforces consent/blocking; polling is never authority to retain pins.
  const leaseLive = nearby.data?.expiresAt && Date.parse(nearby.data.expiresAt) > now;
  const members = sharing && !nearby.isError && leaseLive
    ? visibleMapMembers([...(nearby.data?.self ? [nearby.data.self] : []), ...(nearby.data?.members || [])], now) : [];
  const center = sharing && !nearby.isError && leaseLive ? nearby.data?.center : null;
  const selectedEvent = eventPins.find(pin => pin.id === selectedEventId);
  const ownArea = presence.area || center;
  const freshArea = presence.area || (center && nearby.data?.expiresAt
    ? { ...center, expiresAt: nearby.data.expiresAt } : null);
  const nearEvents = nearbyEventPins(eventPins, freshArea, now);
  const nearMembers = members.filter(member => member.id !== nearby.data?.self?.id);
  const mapCenter = selectedEvent || ownArea || savedArea || { latitude: 39.5, longitude: -98.35 };
  const mapZoom = selectedEvent || ownArea ? 12 : savedArea ? 8 : 3;
  const open = (member: MapMember) => router.push(mapMemberProfilePath(member.username));
  const failed = status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE;

  return (
    <section aria-label="Events and people map" className="p-4 space-y-4">
      {!ready ? <p role={failed ? 'alert' : 'status'}>{failed ? 'Google Maps could not load. Sharing cannot be enabled here. You can still turn existing sharing off below.' : 'Loading nearby map…'}</p> : null}
      {!ready ? <LocationControls allowSharing={false} /> : null}
      {ready ? (
        <>
          <div className="relative h-[360px] sm:h-[440px] overflow-hidden rounded-xl" aria-label="Event flyers and approximate member locations">
            <Map defaultCenter={{ lat: mapCenter.latitude, lng: mapCenter.longitude }} defaultZoom={mapZoom} gestureHandling="cooperative" disableDefaultUI={false}>
              <MapFocus latitude={mapCenter.latitude} longitude={mapCenter.longitude} zoom={mapZoom} revision={selectedEvent?.id || presence.area?.expiresAt || nearby.data?.expiresAt || "overview"} />
              {eventPins.map(pin => <EventFlyerMarker key={`event:${pin.id}`} pin={pin} onClick={() => { onSelectEvent?.(pin.id); onOpenEvent?.(pin.id); }} />)}
              <ClusteredMembers members={members} selfId={nearby.data?.self?.id} initialZoom={mapZoom} onOpen={open} />
            </Map>
          </div>
          <details open={settingsOpen} onToggle={event => setSettingsOpen(event.currentTarget.open)}>
            <summary className="min-h-11 cursor-pointer rounded-xl px-3 py-3 text-sm text-white/70">Map settings</summary>
            {settingsOpen ? <div className="space-y-3 pt-3">
              <p className="text-sm text-white/65">Avatars show an approximate area, not an exact location or event attendance. Only members who choose to share appear.</p>
              {presence.error ? <p role="alert">{presence.error}</p> : null}
              {nearby.isError ? (
                <div role="alert"><p>Nearby people could not be refreshed. Locations have been hidden.</p><button className="min-h-11 px-4 rounded-xl bg-white/10" onClick={() => void nearby.refetch()}>Retry nearby people</button></div>
              ) : null}
              {ready && sharing && !center && !nearby.isError && !presence.error ? <p role="status">{presence.isUpdating || nearby.isPending ? 'Updating your approximate location…' : 'A fresh location is needed to show nearby people.'}</p> : null}
              {ready && !ownArea && !presence.error ? <p role="status">{savedArea ? `Showing your saved area: ${savedArea.label}. This is not a current device location.` : 'Showing public event locations, not events near you. Your location has not been established on this map.'}</p> : null}
              {ready && enabled ? <button type="button" disabled={presence.isUpdating} onClick={() => void presence.requestLocation()} className="min-h-11 rounded-xl border border-white/30 px-4 disabled:opacity-50">{presence.isUpdating ? "Updating location…" : "Update my location"}</button> : null}
            </div> : null}
          </details>
          <MapSharingConsent active={ready} controlsVisible={settingsOpen} />
          {freshArea ? <h2 className="text-lg font-semibold">Near You</h2> : null}
          {freshArea ? <p className="text-sm text-white/60">Public events within about 25 miles of your approximate area.</p> : null}
          {freshArea && nearEvents.length === 0 ? <p role="status">No public events within about 25 miles in the current event list.</p> : null}
          <ul aria-label="Events near you" className="space-y-2">{nearEvents.map(pin => <li key={pin.id}><button type="button" className="min-h-11 w-full rounded-xl border border-white/15 p-3 text-left" onClick={() => { onSelectEvent?.(pin.id); onOpenEvent?.(pin.id); }}>{pin.title}</button></li>)}</ul>
          {sharing ? <h3 className="font-semibold">People near you</h3> : null}
          {sharing && nearMembers.length === 0 ? <p role="status" className="text-sm text-white/60">No other members are sharing a fresh approximate location nearby.</p> : null}
          <ul aria-label="Nearby members" className="grid sm:grid-cols-2 gap-2">
            {nearMembers.map((member) => (
              <li key={member.id} className="min-w-0"><button className="w-full min-h-14 rounded-xl border border-white/15 p-3 flex items-center gap-3 text-left" onClick={() => open(member)}><Avatar member={member} /><span className="min-w-0 break-words"><span className="block font-semibold">{member.displayName || member.username}</span><span className="block text-sm text-white/60">@{member.username} · approximate area</span></span></button></li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function Avatar({ member }: { member: MapMember }) {
  const storeRef = useRef<StoreApi<FailedImageSourceState> | null>(null);
  if (storeRef.current === null) storeRef.current = createFailedImageSourceStore();
  const failedSource = useStore(storeRef.current, (state) => state.failedSource);
  const setFailedSource = storeRef.current.getState().setFailedSource;
  const src = mapAvatarUrl(member.avatarUrl);
  return src && failedSource !== src
    ? <img src={src} alt="" referrerPolicy="no-referrer" className="w-11 h-11 shrink-0 rounded-sm object-cover" onError={() => setFailedSource(src)} />
    : <span aria-hidden="true" className="w-11 h-11 shrink-0 rounded-sm bg-[#8A40CF] flex items-center justify-center font-bold">{mapMemberInitials(member)}</span>;
}

function AvatarMarker({ member, onClick, self = false }: { member: MapMember; onClick: () => void; self?: boolean }) {
  return <RoundedMapMarker latitude={member.latitude} longitude={member.longitude}
    title={`${self ? "You" : member.displayName || member.username} — approximate area`}
    source={mapAvatarUrl(member.avatarUrl)} fallback={mapMemberInitials(member)}
    onClick={onClick} />;
}

/** Follow an explicit event selection or a newly published coarse area, not the expiry clock. */
function MapFocus({ latitude, longitude, zoom, revision }: { latitude: number; longitude: number; zoom: number; revision: string }) {
  const map = useMap();
  useEffect(() => { map?.panTo({ lat: latitude, lng: longitude }); map?.setZoom(zoom); }, [map, latitude, longitude, zoom, revision]);
  return null;
}

function EventFlyerMarker({ pin, onClick }: { pin: EventMapPin; onClick: () => void }) {
  return <RoundedMapMarker latitude={pin.latitude} longitude={pin.longitude}
    title={`Event: ${pin.title}`} source={mapAvatarUrl(pin.flyerUrl)}
    fallback="EVENT" height={60} onClick={onClick} />;
}

/** Groups are derived from the current authorized members on every render. */
function ClusteredMembers({ members, selfId, initialZoom, onOpen }: { members: MapMember[]; selfId?: string; initialZoom: number; onOpen: (member: MapMember) => void }) {
  const map = useMap();
  const storeRef = useRef<StoreApi<MapClusterState> | null>(null);
  if (storeRef.current === null) storeRef.current = createMapClusterStore(initialZoom);
  const zoom = useStore(storeRef.current, (state) => state.zoom);
  const selectedIds = useStore(storeRef.current, (state) => state.selectedIds);
  const { setZoom, setSelectedIds, pruneSelectedIds } = storeRef.current.getState();
  const trigger = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const close = () => { setSelectedIds([]); if (trigger.current?.isConnected) trigger.current.focus(); };
  const hasSelection = selectedIds.length > 0;
  useEffect(() => { if (hasSelection) closeButton.current?.focus(); }, [hasSelection]);
  useEffect(() => {
    if (!map) return;
    const update = () => setZoom(map.getZoom() ?? initialZoom);
    update();
    const listener = map.addListener("zoom_changed", update);
    return () => listener.remove();
  }, [map, initialZoom]);
  const selected = members.filter(member => selectedIds.includes(member.id)).sort((a, b) => Number(b.id === selfId) - Number(a.id === selfId));
  useEffect(() => {
    // Prune selection so a later re-opt-in cannot reopen an old chooser.
    pruneSelectedIds(new Set(members.map(member => member.id)));
  }, [members]);
  return <>
    {clusterMapMembers(members, zoom).map(cluster => {
      if (cluster.members.length === 1) {
        const member = cluster.members[0];
        return <AvatarMarker key={cluster.id} member={member} self={member.id === selfId} onClick={() => onOpen(member)} />;
      }
      const includesSelf = cluster.members.some(member => member.id === selfId);
      const previews = [...cluster.members].sort((a, b) => Number(b.id === selfId) - Number(a.id === selfId)).slice(0, 2);
      return <RoundedMapMarker key={cluster.id} latitude={cluster.latitude} longitude={cluster.longitude}
        title={`${cluster.members.length} people in this area${includesSelf ? ', including you' : ''}. View people`}
        source={null} fallback="" width={76} height={44} unframed
        onClick={() => { trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setSelectedIds(cluster.members.map(member => member.id)); }}>
        <span className="relative block h-11" style={{ width: 76 }} data-avatar-cluster aria-hidden="true">
          {previews.map((member, index) => <span key={member.id}
            className="absolute top-0 block rounded-sm ring-2 ring-white shadow-md"
            style={{ left: index * 32, zIndex: previews.length - index }}
            data-preview-member={member.id}><Avatar member={member} /></span>)}
        </span>
      </RoundedMapMarker>;
    })}
    {selected.length ? <section onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }} aria-label="People in this area" className="absolute bottom-3 left-3 right-3 z-10 rounded-xl border border-white/20 bg-[#11121d] p-3 shadow-xl" style={{ maxHeight: '75%', overflowY: 'auto' }}>
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{selected.length} people in this area</h3><button type="button" ref={closeButton} aria-label="Close people in this area" className="min-h-11 min-w-11 rounded-sm bg-white/10" onClick={close}>×</button></div>
      <p className="text-xs text-white/60 mb-2">Approximate area · not an exact location</p>
      <ul className="grid sm:grid-cols-2 gap-2">{selected.map(member => <li key={member.id} className="min-w-0"><button type="button" className="flex w-full items-center gap-3 rounded-sm p-2 text-left hover:bg-white/10 focus-visible:outline-2" onClick={() => onOpen(member)}><Avatar member={member} /><span className="min-w-0 break-words"><span className="block font-semibold">{member.displayName || member.username}{member.id === selfId ? ' · You' : ''}</span><span className="block text-xs text-white/60">@{member.username}</span></span></button></li>)}</ul>
    </section> : null}
  </>;
}
