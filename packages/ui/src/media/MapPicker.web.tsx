"use client";
import { getGoogleMapsPublicKey } from "../google-maps-public-config";

import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { APIProvider, Map, Marker } from "@vis.gl/react-google-maps";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapPickerProps {
  /** Google Maps JS API key. Falls back to the shared browser-public Maps configuration. */
  apiKey?: string;
  /** Controlled selected point. */
  value?: LatLng | null;
  /** Initial center if no value. Default NYC. */
  defaultCenter?: LatLng;
  /** Fires when the user taps the map (location picker mode). */
  onChange?: (point: LatLng) => void;
  /** Read-only: render a fixed marker, ignore taps. */
  readOnly?: boolean;
  zoom?: number;
  /** Height in px. Default 280. */
  height?: number;
}

/**
 * Interactive map / location picker (web) via `@vis.gl/react-google-maps` — the
 * React-equivalent of the native react-native-maps picker. For read-only display
 * an embed iframe is also acceptable; this gives tap-to-place. Native sibling
 * uses react-native-maps.
 */
export function MapPicker({
  apiKey,
  value,
  defaultCenter = { lat: 40.7128, lng: -74.006 },
  onChange,
  readOnly,
  zoom = 12,
  height = 280,
}: MapPickerProps) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `value` seeds the picked point once per mount
  const store = useMemo(() => createStore<{ point: LatLng | null }>()(() => ({ point: value ?? null })), []);
  const point = useStore(store, (s) => s.point);
  const key = apiKey ?? getGoogleMapsPublicKey();
  const center = value ?? point ?? defaultCenter;

  return (
    <div className="w-full overflow-hidden rounded-2xl" style={{ height }}>
      <APIProvider apiKey={key}>
        <Map
          defaultCenter={center}
          defaultZoom={zoom}
          gestureHandling="greedy"
          disableDefaultUI
          onClick={(e) => {
            if (readOnly) return;
            const ll = e.detail.latLng;
            if (!ll) return;
            const next = { lat: ll.lat, lng: ll.lng };
            store.setState({ point: next });
            onChange?.(next);
          }}
        >
          {(value ?? point) ? <Marker position={value ?? point ?? center} /> : null}
        </Map>
      </APIProvider>
    </div>
  );
}
