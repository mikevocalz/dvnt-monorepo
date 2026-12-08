/** Node 24. Install esbuild, playwright, React and lucide from the web lockfile.
 * LYNK_TEST_NODE_MODULES optionally points to scoped disposable test dependencies. */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const root = path.resolve(__dirname, "..");
const lookup = [process.env.LYNK_TEST_NODE_MODULES, path.join(root, "apps/web/node_modules"), root].filter(Boolean);
const load = (name) => require(require.resolve(name, { paths: lookup }));
const { build } = load("esbuild");
const { chromium, webkit } = load("playwright");
const feature = path.join(root, "apps/web/src/app/(lynk-test)/sneaky-lynk-private-test");
const names = ["host", "guest-one", "guest-two"];
const seats = names.map((seat, i) => {
  const code = String(i + 1).repeat(43);
  return { seat, code, peerToken: "synthetic-token-seat-" + i, peerId: "peer-" + i,
    inviteDigest: createHash("sha256").update(code).digest("hex") };
});

(async () => {
  const { admitPrivateGroup } = await import(pathToFileURL(path.join(feature, "access.ts")));
  const source = 'import {createRoot} from "react-dom/client"; import {PrivateGroupTest} from ' +
    JSON.stringify(path.join(feature, "private-group-test.tsx")) +
    ';for(const e of document.querySelectorAll("[data-fixture-seat]"))createRoot(e).render(<PrivateGroupTest/>);';
  const result = await build({
    stdin: { contents: source, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" } },
    nodePaths: lookup,
    alias: { "@dvnt/app": path.join(root, "packages/app"),
      "@fishjam-cloud/react-client": path.join(__dirname, "fixtures/lynk-private-group-sdk-double.tsx") },
  });
  const js = result.outputFiles[0].contents;
  const html = '<!doctype html><html><style>body{margin:0}.seat{height:480px;overflow:hidden;contain:layout}main{display:flex;flex-direction:column;height:100%;min-height:0}main>div{flex:1;display:flex;min-height:0;overflow:hidden}[data-room-stage]{width:100%;height:100%}[data-stage-scroll]{overflow:hidden}[data-stage-mode]{position:relative}[data-stage-card]{overflow:hidden}[data-stage-card] video{width:100%;height:100%;object-fit:cover}footer{display:flex;flex-shrink:0}</style>' +
    names.map((seat) => '<div class="seat" data-fixture-seat="' + seat + '"></div>').join("") +
    '<script src="/fixture.js"></script></html>';
  let origin;
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/fixture.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" }); res.end(js); return;
    }
    if (req.method === "GET" && req.url === "/sneaky-lynk-private-test") {
      res.writeHead(200, { "Content-Type": "text/html" }); res.end(html); return;
    }
    if (req.method === "POST" && req.url === "/sneaky-lynk-private-test/admit") {
      let body = "";
      for await (const chunk of req) { body += chunk; if (body.length > 256) break; }
      const upstream = await admitPrivateGroup(new Request(origin + req.url, { method: "POST", headers: req.headers, body }),
        { NODE_ENV: "development", DVNT_PRIVATE_LYNK_GROUP_TEST: JSON.stringify({
          fishjamId: "fixture-not-an-account", origin, expiresAt: Date.now() + 300_000, seats,
        }) });
      res.writeHead(upstream.status, Object.fromEntries(upstream.headers)); res.end(await upstream.text()); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  const engines = process.env.LYNK_TEST_CHROMIUM_ONLY === "1" ? [["chromium", chromium]] : [["chromium", chromium], ["webkit", webkit]];
  try {
    for (const [name, engine] of engines) {
      const browser = await engine.launch();
      try {
        const page = await browser.newPage({ viewport: { width: name === "webkit" ? 390 : 1280, height: 850 } });
        const outOfFixture = [];
        const pageErrors = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.route("**/*", (route) => {
          if (new URL(route.request().url()).origin === origin) return route.continue();
          outOfFixture.push(route.request().url()); return route.abort();
        });
        await page.goto(origin + "/sneaky-lynk-private-test");
        const forSeat = (i) => page.locator('[data-fixture-seat="' + names[i] + '"]');
        for (let i = 0; i < 3; i++) {
          await forSeat(i).getByLabel("Private invite code").fill(seats[i].code);
          await forSeat(i).getByRole("button", { name: "Join private test" }).click();
          await forSeat(i).locator('[data-test-connection="Connected"]').waitFor();
        }
        assert.equal(await page.locator("video").count(), 0, "join must not capture any camera");
        assert.equal(await page.locator("audio").count(), 0, "join must not capture any microphone");
        const start = async (i) => {
          await forSeat(i).getByRole("button", { name: "Turn camera on" }).click();
          await forSeat(i).getByRole("button", { name: "Turn microphone on" }).click();
        };
        for (let i = 0; i < 3; i++) await start(i);
        const validateDirections = async () => {
          await page.waitForFunction((seats) => seats.every((seat) => {
            const host = document.querySelector('[data-fixture-seat="' + seat + '"]');
            return host.querySelectorAll("audio[data-peer-audio]").length === 2;
          }), names, { timeout: 30_000 });
          for (let i = 0; i < 3; i++) await forSeat(i).getByRole("button", { name: "Hear room audio" }).click();
          await page.waitForFunction((seats) => seats.every((receiver) => {
            const host = document.querySelector('[data-fixture-seat="' + receiver + '"]');
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            return seats.every((sender, index) => {
              if (sender === receiver) return true;
              const video = host.querySelector('[data-tile="' + sender + '"] video');
              const audio = host.querySelector('[data-peer-audio="peer-' + index + '"]');
              if (!video || !audio || video.videoWidth === 0 || video.currentTime <= 0 ||
                  audio.currentTime <= 0 || video.srcObject.getAudioTracks().length !== 0 ||
                  audio.srcObject.getVideoTracks().length !== 0) return false;
              ctx.drawImage(video, 0, 0);
              const rgb = ctx.getImageData(48, 32, 1, 1).data;
              return rgb[index] > 105 && rgb[index] > rgb[(index + 1) % 3] + 45 && rgb[index] > rgb[(index + 2) % 3] + 45;
            });
          }), names, { timeout: 15_000 }).catch(async (error) => {
            const snapshot = await page.evaluate(() => [...document.querySelectorAll("[data-fixture-seat]")].map((seat) => ({
              seat: seat.getAttribute("data-fixture-seat"),
              videos: [...seat.querySelectorAll("video")].map((v) => {
                const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
                if (v.videoWidth) ctx.drawImage(v, 0, 0);
                return { peer: v.closest("[data-tile]")?.getAttribute("data-tile"), time: v.currentTime,
                  width: v.videoWidth, muted: v.muted, paused: v.paused,
                  color: [...ctx.getImageData(48, 32, 1, 1).data] };
              }),
              audio: [...seat.querySelectorAll("audio")].map((a) => ({ peer: a.dataset.peerAudio, time: a.currentTime, paused: a.paused })),
            })));
            throw new Error("Synthetic track playback did not meet the six-direction check: " + JSON.stringify(snapshot), { cause: error });
          });
        };
        await validateDirections();
        await forSeat(1).getByRole("button", { name: "Reconnect to test" }).click();
        await forSeat(1).getByRole("button", { name: "Turn camera on" }).waitFor();
        await start(1);
        await validateDirections();
        await forSeat(2).getByRole("button", { name: "Leave test" }).click();
        await forSeat(2).getByLabel("Private invite code").waitFor();
        assert.equal(await forSeat(2).locator("video, audio").count(), 0);
        assert.deepEqual(outOfFixture, []);
        assert.deepEqual(pageErrors, []);
        process.stdout.write(name + ": six synthetic track directions displayed and played before and after clean rejoin. Fishjam and transport are simulated.\n");
      } finally { await browser.close(); }
    }
  } finally { server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
