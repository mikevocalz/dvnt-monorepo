# DVNT first-join MoQ ingress
This experimental deployment target gives WebSocket clients a stable DVNT
address when the direct path to the Fishjam name fails. There is no codec,
room, billing, permission, token minting or participant-state change. The
optional web build flag defaults off. Nothing in this branch provisions DNS.
The Worker admits only the two configured DVNT web origins, uses exactly one
server-configured Fishjam project, and returns Fishjam's WebSocket upgrade
without handling video frames in the function. Fishjam still verifies the
same scoped authorization. Origins are not a substitute for provider auth.
No media or credential logging is configured. Before deploying, verify that
DNS, platform, WAF and observability settings cannot retain JWT query strings.
Never attach the Worker to the apex/storefront; use a dedicated hostname
under an authorized DVNT DNS zone. Keep the feature flag off until a
provider-approved route is in place. For nonproduction testing, use a
separate project with synthetic accounts.

When explicitly enabled, WebSocket-only browsers use the first-party URL
at initial join. A Chromium browser with a healthy direct connection keeps
it. If the direct connection cannot finish within 2.5 seconds, the same
scoped grant can go to the fixed DVNT ingress once for that peer lifetime.
There is no route switch for a terminal SDK error, expired grant, removed
room/account or disabled rollout.

## Release gate
- Confirm opaque WebSocket forwarding including negotiated QMux protocol
  and connection lifecycle, plus expired and unauthorized grant refusal.
- In a private test, use actual participants across WebKit/iPhone and
  Chromium. Both remote canvases must decode multiple changing frames on
  the initial join; local previews, HTTP 101 and announcement events are
  not sufficient. Repeat with multiple guests and longer than a token
  renewal, plus network disruption and a return to steady-state.
- Check alternative ingress from the affected network with normal DNS and
  confirm the original direct path on unaffected desktop clients.
- Enable `NEXT_PUBLIC_LYNK_FIRST_PARTY_RELAY=1` only for a verified release.
  Rollback: remove the flag and promote the last known deployment.
