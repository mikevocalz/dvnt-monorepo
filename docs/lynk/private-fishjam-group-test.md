# Private Sneaky Lynk Fishjam conference qualification

This is a publisher-only test, not a new public room mode. Ordinary Sneaky Lynk continues to use its current media path, chat, access rules and billing. The test uses the existing web SDK and actual Lynk visual stage. A production deployment, an unconfigured preview, an expired window, or an invalid invite cannot admit anyone.

## Prepare one isolated room

1. Use a dedicated Fishjam test environment, not the live DVNT room or its management token. Verify that one three-person conference is covered. Provision **one** conference (H.264, three peers) and obtain three distinct peer IDs and tokens from that room. Keep the management token and any sandbox URL on the server/operator side. The [Fishjam conference guide](https://documentation.fishjam.io/docs/examples/react#minimal-react) covers the SDK flow; [the token model](https://documentation.fishjam.io/docs/0.29.0/explanation/security-tokens) explains why these tokens are for test publishers only, not listener seats.
2. Generate distinct 32-byte random base64url invite codes and store only the SHA-256 hex digests in the temporary preview configuration. Use a protected Vercel **preview**, scoped to this branch alone, or explicitly configured local development. Put the JSON below in a server-only `DVNT_PRIVATE_LYNK_GROUP_TEST` variable, limited to the test deployment. Choose an absolute expiry no more than 30 minutes from start. Preview derives its exact admission origin from Vercel's unique `VERCEL_URL`; only local development needs the `origin` field. Do not assign a production domain or add the variable to a shared environment.
3. On that exact deployment host, open `/sneaky-lynk-private-test`. Give each tester only their own temporary invite code, privately. Do not include tokens, codes, URLs containing secrets, or names in logs or commits.

Manifest shape (placeholders intentionally cannot admit anyone):

```json
{
  "fishjamId": "dedicated-test-project-id",
  "origin": "http://127.0.0.1:3000",
  "expiresAt": 0,
  "seats": [
    { "seat": "host", "peerId": "host-peer-id", "inviteDigest": "<64-hex>", "peerToken": "<host-only>" },
    { "seat": "guest-one", "peerId": "guest-one-peer-id", "inviteDigest": "<64-hex>", "peerToken": "<guest-one-only>" },
    { "seat": "guest-two", "peerId": "guest-two-peer-id", "inviteDigest": "<64-hex>", "peerToken": "<guest-two-only>" }
  ]
}
```

## Acceptance

- Use one physical iPhone, one Mac and a third independent browser. Open all three in the same isolated room. Verify no local device prompt before pressing a media control.
- Each publisher explicitly enables camera and microphone. Confirm every other peer sees fresh moving frames and hears intelligible input, with no duplicate audio. Verify the local preview is mirrored and muted. Check which remote directions fail, rather than treating a connected label or local self-view as success.
- Briefly interrupt one participant's connection; confirm the others stay connected, SDK bounded retries don't split the room, and the affected peer can see and be seen when they return. Also exercise the explicit clean reconnect action. A clean manual reconnect resets camera and microphone permission intent; turn them back on.
- Leave, check media is released, then destroy the dedicated Fishjam room/peers through the provider and remove the preview config. The UI deadline protects the test app, not the provider token in other clients. Do not call a pilot pass a production release or enable listener access; listener/mute rules need separate server enforcement before offering group transport to normal rooms.

## Local checks

```sh
node --test 'apps/web/src/app/(lynk-test)/sneaky-lynk-private-test/access.test.ts'
node scripts/test-lynk-private-group-browser.cjs
```

The browser regression substitutes the Fishjam hooks and feeds real synthetic camera and microphone tracks to the actual display/control components. It verifies stream rendering, not WebRTC transport, the Fishjam service, real devices, permissions on live rooms, or production readiness.
