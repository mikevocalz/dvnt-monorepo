# Isolated Lynk connection probe

This standalone fixture exercises the draft's exact route selection and grant lifetime code with actual browser sockets and a pinned upstream open-source MoQ relay on loopback. A stalled Chromium peer must take the alternate path once, a WebKit peer takes that path immediately, and a healthy Chromium peer stays on the direct path. Every peer must decode three changing synthetic canvas frames from each of the two others. It does not use an app account, a camera, a production credential, or an external media provider. Canvas frames measure transport and pixel delivery; they do not qualify a production codec, service, or iPhone.

## Local test

Use Node 24 and Linux x86_64 for the pinned relay. Install Chromium and WebKit with a Playwright 1.56.1 toolchain, then:

```sh
npm ci --ignore-scripts
bash install-probe-relay.sh
LYNK_PLAYWRIGHT_DEPS=/path/to/playwright/node_modules node run.mjs
```

The runner generates an ephemeral test key, retains no test frames, checks that unauthenticated requests are denied, and closes the browsers and relay. It rejects all cross-origin fixture traffic and cannot dial the publicly named DVNT or provider addresses. The temporary alternate and direct endpoints exist only on the test origin. With `LYNK_CHROMIUM_ONLY=1`, the simulated iPhone uses Chromium; this is explicitly reported and is not a WebKit pass.

## Optional isolated hosted test

Never deploy this fixture into the live Web app or attach a DVNT domain. A separately approved, temporary Render web service can run this directory with Node 24, a SHA-locked relay install, no automatic deployment, and one ephemeral `LYNK_PROBE_KEY`. `RENDER_EXTERNAL_URL` supplies the exact allowed HTTPS origin. The server rejects any other WebSocket origin, permits three one-use grants total, bounds each connection's lifetime and bytes, and only bridges to the local fixture relay. No real grants, storage, or provider credentials are allowed. Remove access when the one test ends. Keep the test key out of commits and logs.

From the renderer, set `LYNK_PROBE_TEST_ORIGIN` to the approved fixture origin, provide the same ephemeral `LYNK_PROBE_KEY` via environment, and run `run.mjs`. A pass validates the synthetic failure and recovery on that hosted path only. It is not authorization to enable production routing or to invite a real participant.
