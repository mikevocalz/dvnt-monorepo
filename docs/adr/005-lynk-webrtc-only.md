# ADR 005: Sneaky Lynk runs on Fishjam WebRTC only

Status: accepted (decided by Mike, 2026-12-09). Lane WS-1 of the one-room program.

## Context

Until December 2026 a Sneaky Lynk could run on one of two transports:

- MoQ (`react-native-moq` 0.3.0 in the app, `@moq/*` on the web), for every room the app created and every event room.
- The Fishjam conference (`fishjam-webrtc`), for video rooms created on the web since `20261208211832_lynk_rtc_conference.sql`.

`video_join_room` refused a `fishjam-webrtc` room to anything but the current web build, and refused every event room, with `room_media_upgrade`. So a Lynk made on the web could not be joined from the app. The audit ("Web and app are two different rooms", commit 9c95264) traced this, and MoQ had also been unreliable in rooms: web MoQ decodes into canvases with a manual Rotate control and publishes a single HD track.

## Decision

Every Sneaky Lynk and Sneaky Lynk event room runs on the Fishjam conference, on iOS, Android and web. 1:1 calls keep their own Fishjam path. The Lynk Live route (`/lynk/[roomId]`) was out of scope at first (open item D); it was deleted with the rest of MoQ on 2026-12-14 (see the update below).

- The app uses `@fishjam-cloud/react-native-client` 0.29.0 (already shipped for calls); the web keeps `@fishjam-cloud/react-client` 0.31.0. Their signalling code is byte-identical apart from a version label (WS-0 baseline, `00-baseline.md` section b: the two `ts-client` builds differ only in a version string).
- `video_create_room` creates every Lynk as `fishjam-webrtc`; the check `lynk_rtc_lynk_only` allows it for any Lynk and never for a call.
- A room's transport is immutable (`guard_lynk_media_transport`). Rooms created on MoQ keep it until they end; no live room is migrated.
- Clients declare the conference path with `mediaTransportVersion: 1` on join. A client that does not is refused with `room_media_upgrade` for a conference room.
- Both clients reach Fishjam signalling through the DVNT ingress (`infra/lynk-rtc-ingress`) when `EXPO_PUBLIC_LYNK_RTC_ORIGIN` is set: on Vercel production for the web, in every `apps/mobile/eas.json` build profile for the app. Both resolve it with `packages/app/lib/lynk/rtc-ingress.ts`, which falls back to fishjam.io for any value that is not a bare https origin. The Worker is deployed by hand from the Cloudflare dashboard and checked with `infra/lynk-rtc-ingress/probe.mjs` against the live host. Peer tokens come only from `video_join_room` after admission; `video_refresh_token` refuses `fishjam-webrtc` rooms.
- Video tiles fill with `objectFit: cover` (RTCView in the app, `<video>` on the web).

## What was removed from Sneaky Lynk

Each piece was checked for importers outside Sneaky Lynk first (`git grep`, listed in the PR).

| Removed | Notes |
|---|---|
| The MoQ branch of the app room: `useLynkBroadcast.native` in `useVideoRoom`, MoQ publishers in `mergeParticipants` | The app room runs the conference only |
| `features/sneaky-lynk/ui/RoomVideoPlayback.tsx`, `RemoteAudioLayer.tsx`, `native-playback-key.ts` | MoQ player ownership and audio-only players. Conference audio plays from the SDK with no component |
| `features/sneaky-lynk/session/moq-transport.ts` and its test | A MoQ session adapter with no runtime importer |
| MoQ capture in the app's prejoin preview and practice space (`react-native-moq` `useCamera`/`useMicrophone`) | Replaced by the Fishjam SDK's device hooks |
| The MoQ branch of the web room: `useLynkBroadcast.web` in `room.web.tsx` | The web room runs the conference only |
| The web canvas tile and its Rotate control (`ui/web/room-stage.tsx`) | Conference video is a `<video>` element |
| The per-join Fishjam room and peer that `video_join_room` created for MoQ rooms | Nothing read them. Two simultaneous first joins each created a Fishjam room and the second overwrote `video_rooms.fishjam_room_id`, leaking the first (found by WS-3). A MoQ room is now admitted with no Fishjam work, for the Lynk Live route |

Kept at first, because the Lynk Live route still imported them (open item D): `react-native-moq`, the `@moq/*` packages and their pnpm patches, `lib/lynk/useLynkBroadcast.*`, `lib/lynk/useLynkViewer.*`, `lib/lynk/useMoqToken.ts` and its helpers, the `lynk-moq-token` edge function and `_shared/lynk-moq-access.ts`. All of them went on 2026-12-14.

## Consequences

- One room for everyone: a Lynk made anywhere can be joined anywhere.
- Rollout order matters. The app build with the conference path has to be the minimum supported version before `video_create_room` makes app-created rooms `fishjam-webrtc`; older builds cannot join them. The step that removes MoQ from the clients and from `video_join_room` ships only when no MoQ Sneaky Lynk is open:
  `select count(*) from video_rooms where room_kind = 'lynk' and status = 'open' and media_transport = 'moq';` must return 0.
- After that step, a Sneaky Lynk client (one that sends `mediaTransportVersion: 1`) joining a MoQ room is told the Lynk has ended, before it takes a seat.
- A native tile moving between the host stage and the gallery may remount its `RTCView`. That re-attaches a renderer; the subscription and audio belong to the SDK. With MoQ a room-level player provider kept playback alive across such moves; it is no longer needed.
- The Lynk Live route cannot open rooms created from now on: `lynk-moq-token` and `lynk-livestream-token` already refuse `fishjam-webrtc` rooms. No screen links to that route today; this is reported under open item D.
- The per-room peer limit at 50 is not published by Fishjam and remains an open question with them.
- Room type stays `conference` for audio-only Lynks too. `audio_only` is cheaper but is a pricing decision.

## Alternatives considered

- MoQ everywhere (the plan in the audit, Dec 9 morning): rejected by Mike the same day because MoQ had not been reliable in rooms, and web MoQ needed canvas decoding, a Rotate control and a second rendition.
- Keep both transports and pick per room: leaves two media stacks, two tile renderers and two failure models in every client, which is what produced the split rooms.

## Update 2026-12-14: MoQ removed (open item D closed)

Production had no open MoQ Sneaky Lynk (`select media_transport, status, room_kind, count(*) from video_rooms group by 1,2,3` on 2026-12-14: every `moq` Lynk row is `ended`; the only open `moq` rows are `call` rows, which never read the column). Nothing linked to `/lynk/[roomId]`. So the Lynk Live route and every MoQ piece were deleted:

- Routes: `apps/mobile/app/(protected)/lynk/[roomId].tsx`, `apps/web/src/app/(frontend)/feed/lynk/[roomId]/page.tsx`, `packages/app/features/screens/(protected)/lynk/[roomId]/*`.
- Packages: `react-native-moq`, `@moq/net`, `@moq/publish`, `@moq/signals`, `@moq/watch`, `@zod/mini`, their pnpm patches, the MoQ pod and the moq-kit Swift packages in the iOS project, and the `with-dedupe-xcframework-signatures` config plugin that existed only for the MoqFFI xcframework.
- Client code: `useLynkBroadcast.*`, `useLynkViewer.*`, `useMoqToken`, `useNativeMoqSession`, `useMoqRelayAuthorization`, the relay-authorization, token-session and signals helpers, the web capture source, `moqPlayerHtml` and the `MoqViewerSource`/`moqViewer`/`canvasRef` props of `VideoTile`, and the web `react-native-moq` shim.
- Server: the `lynk-moq-token` and `lynk-livestream-token` functions and `_shared/lynk-moq-access.ts`. `video_join_room` answers every MoQ room with `room_ended` before any seat, whatever the client version. `video_list_rooms` no longer lists MoQ rooms and reports `fishjam-webrtc` for every room.
- Build and CI: the web build's MoQ orientation-patch check (`scripts/lynk-orientation-build.cjs`), the MoQ orientation probe workflow and the MoQ SDK fixture tests. The local-telemetry test from that workflow moved to `local-web-verification.yml`.

`video_rooms.media_transport` keeps its `moq` value and default for existing rows and for calls; the column is not migrated. `useFrameworks: "dynamic"` and Android `minSdkVersion: 30`, both adopted for the MoQ native client, stay until a build without them is verified.

