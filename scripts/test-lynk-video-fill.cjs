/**
 * Sneaky Lynk video reaches the native view, and fills its tile (WS-2).
 *
 * Renders the app's two RTCView callers through the INSTALLED Fishjam wrapper
 * (`@fishjam-cloud/react-native-client/dist/overrides/RTCView.js`), with only
 * the native component it forwards to (`@fishjam-cloud/react-native-webrtc`)
 * replaced by a recorder. The wrapper turns `mediaStream` into the native
 * `streamURL`; a tile that passes anything else gives the native view no
 * stream, so it draws nothing. Not device QA: DEVICES.md W2-1 to W2-12 cover
 * the pictures.
 *
 *   node --test scripts/test-lynk-video-fill.cjs
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..");
const paths = [process.env.LYNK_PROBE_DEPS || root];
const resolve = (name) => require.resolve(name, { paths });
const wrapperPath = resolve("@fishjam-cloud/react-native-client/dist/overrides/RTCView.js");

const windows = [];
const roots = [];

async function renderer() {
  const { Window } = await import(pathToFileURL(resolve("happy-dom")).href);
  const window = new Window();
  windows.push(window);
  Object.assign(global, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const React = require(resolve("react"));
  const { createRoot } = require(resolve("react-dom/client"));
  const { act } = React;
  return async (element) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    roots.push(root);
    await act(async () => root.render(element));
    return { root, host };
  };
}

// A failed assertion must still end the run: unmount every root and close
// every window, or the open DOM keeps node alive and the suite hangs.
test.after(async () => {
  const { act } = require(resolve("react"));
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  for (const window of windows.splice(0)) await window.happyDOM.close();
});

/** Bundle `entry` with the real Fishjam wrapper and recorded native views. */
async function load(entry) {
  globalThis.__nativeVideo = [];
  const bundle = await require(resolve("esbuild")).build({
    stdin: { resolveDir: root, loader: "tsx", contents: entry },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    plugins: [
      {
        name: "native-views",
        setup(build) {
          build.onResolve({ filter: /^(react|react\/jsx-runtime)$/ }, ({ path: name }) => ({
            path: resolve(name),
            external: true,
          }));
          // The SDK entry pulls in the whole client; the tile only needs RTCView.
          build.onResolve({ filter: /^@fishjam-cloud\/react-native-client$/ }, () => ({ path: wrapperPath }));
          build.onResolve(
            {
              filter:
                /^(react-native|react-native-webview|@fishjam-cloud\/react-native-webrtc|react-native-moq|\.\/RoomVideoPlayback|\.\/native-playback-key|\.\/moqPlayerHtml)$/,
            },
            ({ path: name }) => ({ path: name, namespace: "adapter" }),
          );
          build.onLoad({ filter: /.*/, namespace: "adapter" }, ({ path: name }) => ({
            loader: "jsx",
            contents: {
              "react-native": `export const View=({children,style})=><div data-style={JSON.stringify(style??null)}>{children}</div>;export const Text=({children})=><span>{children}</span>;export const Image=()=>null;export const StyleSheet={create:(s)=>s,absoluteFill:{position:'absolute',left:0,right:0,top:0,bottom:0}};`,
              "react-native-webview": `export const WebView=()=>null;`,
              "@fishjam-cloud/react-native-webrtc": `import {useEffect} from 'react';const record=(kind)=>(props)=>{globalThis.__nativeVideo.push({kind,streamURL:props.streamURL,objectFit:props.objectFit,mirror:props.mirror});useEffect(()=>{globalThis.__nativeMounts=(globalThis.__nativeMounts||0)+1;},[]);return <i data-native-video={props.objectFit}/>;};export const RTCView=record('RTCView');export const RTCPIPView=record('RTCPIPView');`,
              "react-native-moq": `export const VideoView=()=>null;export const PublisherView=()=>null;export const useVideoPlayer=()=>({play(){},stop(){}});`,
              "./RoomVideoPlayback": `export const useRoomVideoPlayback=()=>null;`,
              "./native-playback-key": `export const nativePlaybackKey=()=>'k';`,
              "./moqPlayerHtml": `export const buildMoqPlayerHtml=()=>'';`,
            }[name],
          }));
        },
      },
    ],
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

/** What a Fishjam camera track's `stream` exposes to the wrapper. */
const cameraStream = (id) => ({ toURL: () => id });

test("the shared @dvnt/ui tile hands its stream to the native view, cover by default", { timeout: 20000 }, async () => {
  const render = await renderer();
  const React = require(resolve("react"));
  const { VideoTile } = await load(`export {VideoTile} from './packages/ui/src/video/VideoTile.native';`);
  await render(React.createElement(VideoTile, { stream: cameraStream("guest-1"), label: "Ana" }));
  assert.deepEqual(globalThis.__nativeVideo.at(-1), {
    kind: "RTCView",
    streamURL: "guest-1",
    objectFit: "cover",
    mirror: undefined,
  });
});

test("the app room tile: cover for every stream, contain only for Show whole picture", { timeout: 20000 }, async () => {
  const render = await renderer();
  const React = require(resolve("react"));
  const { RoomVideo } = await load(`export {RoomVideo} from './packages/app/features/sneaky-lynk/ui/RoomVideo';`);
  await render(React.createElement(RoomVideo, { stream: cameraStream("host-1") }));
  assert.deepEqual(globalThis.__nativeVideo.at(-1), {
    kind: "RTCView",
    streamURL: "host-1",
    objectFit: "cover",
    mirror: undefined,
  });
  await render(React.createElement(RoomVideo, { stream: cameraStream("self"), mirror: true }));
  assert.deepEqual(globalThis.__nativeVideo.at(-1), {
    kind: "RTCView",
    streamURL: "self",
    objectFit: "cover",
    mirror: true,
  });
  const { host } = await render(React.createElement(RoomVideo, { stream: cameraStream("guest-2"), objectFit: "contain" }));
  assert.equal(globalThis.__nativeVideo.at(-1).objectFit, "contain");
  assert.equal(globalThis.__nativeVideo.at(-1).streamURL, "guest-2");
  assert.match(host.innerHTML, /#000000/, "the whole picture sits on black bars");
});

test("a stream without toURL never reaches the native view as a stream", { timeout: 20000 }, async () => {
  const render = await renderer();
  const React = require(resolve("react"));
  const { RoomVideo } = await load(`export {RoomVideo} from './packages/app/features/sneaky-lynk/ui/RoomVideo';`);
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(" "));
  try {
    // A DOM MediaStream has no toURL; the wrapper logs and passes no URL.
    await render(React.createElement(RoomVideo, { stream: {} }));
  } finally {
    console.error = original;
  }
  assert.equal(globalThis.__nativeVideo.at(-1).streamURL, undefined);
  assert.ok(logged.some((line) => line.includes("toURL")), "the installed wrapper reports the bad stream");
});

test("switching one tile between cover and whole picture keeps the same native video view", { timeout: 20000 }, async () => {
  const render = await renderer();
  const React = require(resolve("react"));
  const { act } = React;
  const { RoomVideo } = await load(`export {RoomVideo} from './packages/app/features/sneaky-lynk/ui/RoomVideo';`);
  globalThis.__nativeMounts = 0;
  const stream = cameraStream("guest-3");
  const { root, host } = await render(React.createElement(RoomVideo, { stream }));
  const before = host.querySelector("[data-native-video]");
  assert.equal(before.dataset.nativeVideo, "cover");
  await act(async () => root.render(React.createElement(RoomVideo, { stream, objectFit: "contain" })));
  await act(async () => root.render(React.createElement(RoomVideo, { stream })));
  const after = host.querySelector("[data-native-video]");
  // Compare identity as a boolean: a failing deepEqual on two DOM nodes makes
  // node:assert walk the whole document to print a diff, which never ends.
  assert.ok(after === before, "the native view is the same node after two fit changes");
  assert.equal(after.dataset.nativeVideo, "cover");
  assert.equal(globalThis.__nativeMounts, 1, "the native video view mounted once");
});

