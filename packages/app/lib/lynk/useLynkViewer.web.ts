/**
 * useLynkViewer (WEB) — subscribe to a Lynk room namespace over MoQ and render
 * one canvas per admitted/discovered publisher (no reload when a cohost joins
 * or drops).
 *
 * Transport: `@moq` directly (browser WebTransport + WebCodecs → `<canvas>`).
 *   - subscribe token (namespace-scoped) ← `lynk-moq-token`
 *   - `new Moq.Connection({ url })` → auto-reconnect (`Connection`
 *     semantics) with the live origin broadcast map
 *   - read the connection origin's broadcasts to mount one `Watch.Player`
 *     per publisher. Player owns its broadcast, decoders, renderer and audio.
 *   - zero target delay keeps audio enabled for real-time conversation.
 *
 * A viewer NEVER publishes — the token is subscribe-only and there is no publish
 * affordance here. Teardown on `leave()` (call from unmount/leave/background) is
 * a privacy requirement, not a nicety.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Moq from "@moq/net";
import * as Watch from "@moq/watch";
import { Signal, Computed, Derived } from "@moq/signals";
import { useMoqToken } from "./useMoqToken";
import { retryWebRelay } from "./web-relay-recovery";
import { useMoqRelayAuthorization } from "./useMoqRelayAuthorization";
import { deriveLynkState, type LynkState } from "./lynkState";
import { useSignalValue, useSignalSetKey } from "./moq-signals-react";
import type { LynkPublisher, LynkViewerBase } from "./types";
import type { AudioOutputRouter } from "./audio-output-router";

export interface UseLynkViewerResult extends LynkViewerBase {
  /** Relay health alone; an empty room is not a broken receive connection. */
  transportState: LynkState;
  retryRelay: () => boolean;
  /** Attach/detach a `<canvas>` for a publisher path. Pass `null` to detach. */
  attachCanvas: (path: string, canvas: HTMLCanvasElement | null) => void;
}

/** A single connection + its empty-Set fallback live outside React state. */
const EMPTY_PATHS = new Set<Moq.Path.Valid>();

export function useLynkViewer(roomId: string | undefined, audioOutput?: AudioOutputRouter, expectedPeerIds: readonly string[] = []): UseLynkViewerResult {
  const { token, error: tokenError, authorizationScope, refresh } = useMoqToken(roomId, "subscribe", !!roomId);

  // One URL signal feeds Connection; healthy same-scope renewal does not redial.
  const urlSignal = useRef(new Signal<URL | undefined>(undefined));
  const reloadRef = useRef<Moq.Connection | null>(null);
  const backends = useRef(new Map<string, {
    player: Watch.Player;
    canvas: Signal<HTMLCanvasElement | undefined>;
    detached?: boolean;
    requireAnnouncement: Signal<boolean>;
    disposeVideo: () => void;
    bindAudioOutput: (output?: AudioOutputRouter) => void;
  }>());

  const audioOutputRef = useRef(audioOutput);
  useEffect(() => {
    audioOutputRef.current = audioOutput;
    for (const entry of backends.current.values()) entry.bindAudioOutput(audioOutput);
  }, [audioOutput]);

  const [videoAvailability, setVideoAvailability] = useState<Record<string, boolean>>({});
  const [audioAvailability, setAudioAvailability] = useState<Record<string, boolean>>({});
  const [muted, setMutedState] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [ended, setEnded] = useState(false);
  const mutedSignal = useRef(new Signal(false));
  const volumeSignal = useRef(new Signal(1));
  const [paths, setPaths] = useState<Computed<Set<Moq.Path.Valid>> | null>(null);
  const [reload, setReload] = useState<Moq.Connection | null>(null);

  // Effects own construction AND cleanup. A render-created connection is
  // already closed after StrictMode/Fast Refresh replays effects; React need
  // not render between cleanup and setup to rebuild it.
  useEffect(() => {
    setEnded(false);
    if (!roomId || typeof window === "undefined") return;
    urlSignal.current.set(undefined);
    const connection = new Moq.Connection({
      url: urlSignal.current,
      enabled: true,
      share: false,
      linger: Moq.Time.Milli.zero,
      // Keep the WebSocket path until a relay has finished protocol setup.
      websocket: { setupRaceTimeout: Moq.Time.Milli(5_000) },
      delay: { timeout: Moq.Time.Milli.zero },
    });
    const announced = new Computed((effect) => {
      const origin = effect.get(connection.origin);
      return origin ? new Set(effect.get(origin.broadcasts()).keys()) : EMPTY_PATHS;
    });
    setPaths(announced);
    reloadRef.current = connection;
    setReload(connection);
    return () => {
      for (const entry of backends.current.values()) {
        entry.disposeVideo();
        entry.player.close();
      }
      backends.current.clear();
      announced.close();
      setPaths((current) => current === announced ? null : current);
      connection.close();
      if (reloadRef.current === connection) reloadRef.current = null;
      setReload((current: Moq.Connection | null) => current === connection ? null : current);
    };
  }, [roomId]);

  useMoqRelayAuthorization(reload, urlSignal.current, ended ? null : token,
    authorizationScope ?? roomId ?? "");

  const retryRelay = useCallback(() => !ended && retryWebRelay(() => reloadRef.current, refresh), [ended, refresh]);

  // Reactive connection status + announced publisher paths.
  const status = useSignalValue(
    reload?.status ?? new Signal<Moq.Connection.Status>("connecting"),
  );
  const connectionError = useSignalValue(
    reload?.error ?? new Signal<Error | undefined>(undefined),
  );
  const error = tokenError ?? connectionError?.message ?? null;
  // A stable STRING makes origin replacement and mutable-collection updates
  // visible to React, including Computed's initial empty microtask.
  const announcedKey = useSignalSetKey(
    paths ?? new Signal<Set<Moq.Path.Valid>>(EMPTY_PATHS),
  );

  // Resolve discovered paths and admitted roster candidates within our namespace.
  const namespace = token?.namespace ?? (roomId ? `lynk/${roomId}` : "");
  // A relay may announce only a namespace prefix, or advertise no discovery.
  // The SDK can still subscribe to a known authorized path. Never make the
  // admitted roster wait for an exact announcement before mounting its player.
  const expectedKey = [...new Set(expectedPeerIds.filter(peer => /^[a-zA-Z0-9_-]+$/.test(peer)))].sort().join("\n");
  const hasToken = !!token;
  const rosterPaths = useMemo(() => new Set(
    hasToken && namespace && expectedKey ? expectedKey.split("\n").map(peer => `${namespace}/${peer}`) : [],
  ), [hasToken, namespace, expectedKey]);
  const rosterPathsRef = useRef(rosterPaths);
  rosterPathsRef.current = rosterPaths;

  useEffect(() => {
    for (const [path, entry] of backends.current) {
      entry.requireAnnouncement.set(!rosterPaths.has(path));
    }
  }, [rosterPaths]);
  const publishers = useMemo<LynkPublisher[]>(() => {
    const out: LynkPublisher[] = [];
    const announced = new Set(announcedKey ? announcedKey.split("\n") : []);
    const candidates = new Set(announced);
    for (const path of rosterPaths) candidates.add(path);
    for (const path of candidates) {
      if (!path) continue;
      if (namespace && !path.startsWith(namespace + "/")) continue;
      const peerId = path.slice(namespace.length + 1);
      if (!/^[a-zA-Z0-9_-]+$/.test(peerId)) continue;
      out.push({ path, peerId, videoAvailable: videoAvailability[path] === true, ...(audioAvailability[path] ? { audioAvailable: true } : {}), ...(announced.has(path) ? {} : { announced: false }) });
    }
    return out;
  }, [announcedKey, namespace, videoAvailability, audioAvailability, rosterPaths]);

  // Detach backends once neither the admitted roster nor discovery retains them.
  useEffect(() => {
    const live = new Set(publishers.map((p) => p.path));
    for (const [path, entry] of backends.current) {
      if (!live.has(path)) {
        entry.disposeVideo();
        entry.player.close();
        backends.current.delete(path);
      }
    }
  }, [publishers]);

  const attachCanvas = useCallback(
    (path: string, canvas: HTMLCanvasElement | null) => {
      const existing = backends.current.get(path);
      if (!canvas) {
        // React ref callbacks may detach/reattach in the same commit. Do not
        // restart the decoder/audio for that churn, but release a truly removed
        // tile (e.g. a roster removal before relay discovery catches up).
        if (!existing) return;
        existing.detached = true;
        queueMicrotask(() => {
          if (backends.current.get(path) !== existing || !existing.detached) return;
          existing.canvas.set(undefined);
          existing.disposeVideo();
          existing.player.close();
          backends.current.delete(path);
        });
        return;
      }
      if (existing) {
        existing.detached = false;
        existing.canvas.set(canvas);
        return;
      }
      if (!reload || reloadRef.current !== reload || ended) return;
      const target = new Signal<HTMLCanvasElement | undefined>(canvas);
      // A relay can negotiate discovery yet fail to announce an admitted peer.
      // The exact path from the roster is sufficient to try subscribing: the
      // room-scoped relay grant still authorizes every request. Discovery-only
      // paths continue to wait for announcements.
      const requireAnnouncement = new Signal(!rosterPathsRef.current.has(path));
      const audioReady = new Signal(!audioOutputRef.current);
      const outputVolume = new Derived([audioReady, volumeSignal.current], (ready, volume) => ready ? volume : 0);
      const player = new Watch.Player({
        origin: reload.origin,
        probe: reload.probe,
        name: Moq.Path.from(path),
        enabled: true,
        announced: requireAnnouncement,
        canvas: target,
        // "instant" also disables audio; zero delay preserves conversation.
        delay: Moq.Time.Milli.zero,
        paused: false,
        muted: mutedSignal.current,
        volume: outputVolume,
      });
      // MoQ decodes to Web Audio, not an HTMLMediaElement. Follow the actual
      // context signal through rendition changes; no player/decoder rebuild.
      let disposeAudio = () => {};
      const bindAudioOutput = (output?: AudioOutputRouter) => {
        disposeAudio();
        let unregister = () => {};
        const update = () => {
          unregister();
          const context = player.audio.out.context.peek();
          const hasAudio = !!context && context.state !== "closed";
          setAudioAvailability(current => current[path] === hasAudio ? current : { ...current, [path]: hasAudio });
          if (!output) { audioReady.set(true); return; }
          audioReady.set(false);
          unregister = context ? output.register(context, ready => audioReady.set(ready)) : () => {};
        };
        const unsubscribeAudio = player.audio.out.context.subscribe(update);
        update();
        disposeAudio = () => { unsubscribeAudio(); unregister(); };
      };
      bindAudioOutput(audioOutputRef.current);
      // Discovery also announces audio-only publishers. Wait for a usable
      // rendition and decoded frame; publisher capture suspension removes the
      // rendition without disconnecting the peer's audio.
      let unavailableFrame: VideoFrame | undefined;
      let lastFrame: VideoFrame | undefined;
      let lastFrameAt = -Infinity;
      let visible = false;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const configSignal = player.video.source.out.config;
      const frameSignal = player.video.out.frame;
      const setAvailable = (value: boolean) => {
        if (visible === value) return;
        visible = value;
        setVideoAvailability(current => ({ ...current, [path]: value }));
      };
      const updateVideo = () => {
        const config = configSignal.peek();
        const frame = frameSignal.peek();
        clearTimeout(expiry);
        if (!config || !frame) {
          unavailableFrame = frame;
          lastFrame = frame;
          lastFrameAt = -Infinity;
          setAvailable(false);
          return;
        }
        if (frame === unavailableFrame) return;
        if (frame !== lastFrame) {
          lastFrame = frame;
          lastFrameAt = performance.now();
          setAvailable(true);
        }
        // An explicit rendition removal hides video immediately. A stall hint
        // alone must not hide a camera that is still producing decoded frames.
        if (config.stalled) {
          const remaining = 750 - (performance.now() - lastFrameAt);
          if (remaining <= 0) setAvailable(false);
          else expiry = setTimeout(() => setAvailable(false), remaining);
        }
      };
      const unsubscribeConfig = configSignal.subscribe(updateVideo);
      const unsubscribeFrame = frameSignal.subscribe(updateVideo);
      updateVideo();
      backends.current.set(path, { player, canvas: target, requireAnnouncement, bindAudioOutput, disposeVideo: () => {
        disposeAudio();
        unsubscribeConfig();
        unsubscribeFrame();
        clearTimeout(expiry);
        setAudioAvailability(current => {
          if (!(path in current)) return current;
          const next = { ...current }; delete next[path]; return next;
        });
        setVideoAvailability(current => {
          if (!(path in current)) return current;
          const next = { ...current }; delete next[path]; return next;
        });
      } });
    },
    [reload, ended],
  );

  const setMuted = useCallback((m: boolean) => {
    setMutedState(m);
    mutedSignal.current.set(m);
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    setVolumeState(clamped);
    volumeSignal.current.set(clamped);
  }, []);

  const leave = useCallback(() => {
    setEnded(true);
    for (const b of backends.current.values()) {
      b.disposeVideo();
      b.player.close();
    }
    backends.current.clear();
    reloadRef.current?.close();
    reloadRef.current = null;
  }, []);

  const statusInputs = {
    hasToken,
    connection: reload ? status : undefined,
    ended,
    error: !!error,
  };

  return {
    state: deriveLynkState({
      ...statusInputs,
      hasMedia: publishers.some(p => p.announced !== false || p.videoAvailable || p.audioAvailable),
    }),
    transportState: deriveLynkState({ ...statusInputs, hasMedia: true }),
    retryRelay,
    error,
    publishers,
    viewerCount: 0, // wired by the screen from existing room presence (useRoomEvents)
    muted,
    setMuted,
    volume,
    setVolume,
    attachCanvas,
    leave,
  };
}
