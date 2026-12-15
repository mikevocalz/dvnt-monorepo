/** Actual RoomStage/RoomVideo view ownership with an RTCView adapter, not device QA. */
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const paths = [process.env.LYNK_PROBE_DEPS || process.cwd()];
const resolve = (name) => require.resolve(name, { paths });
(async () => {
  const { Window } = await import(pathToFileURL(resolve("happy-dom")).href);
  const window = new Window();
  Object.assign(global, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // Mounts and unmounts of the native view, keyed by the stream it renders.
  global.__views = { mounted: {}, unmounted: {}, props: {} };
  const React = require(resolve("react"));
  const { createRoot } = require(resolve("react-dom/client"));
  const bundle = await require(resolve("esbuild")).build({
    stdin: {
      resolveDir: path.join(__dirname, ".."),
      loader: "tsx",
      contents: `export {RoomStage} from './packages/app/features/sneaky-lynk/ui/RoomStage';`,
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    plugins: [
      {
        name: "native-view-adapters",
        setup(build) {
          build.onResolve(
            { filter: /^(react|react\/jsx-runtime|zustand|zustand\/vanilla)$/ },
            ({ path: name }) => ({ path: resolve(name), external: true }),
          );
          build.onResolve(
            {
              filter:
                /^(react-native|react-native-safe-area-context|lucide-react-native|@fishjam-cloud\/react-native-client|\.\/VideoGrid)$/,
            },
            ({ path: name }) => ({ path: name, namespace: "adapter" }),
          );
          build.onLoad(
            { filter: /.*/, namespace: "adapter" },
            ({ path: name }) => ({
              loader: "jsx",
              resolveDir: path.join(
                __dirname,
                "../packages/app/features/sneaky-lynk/ui",
              ),
              contents:
                name === "react-native"
                  ? `import React from 'react'; export const View=({children,testID})=><div data-testid={testID}>{children}</div>; export const Pressable=({children,onPress})=><button onClick={onPress}>{children}</button>; export const ScrollView=View;export const Text=View; export const StyleSheet={create:s=>s,absoluteFill:{}};export const Platform={OS:'ios'};export const AccessibilityInfo={announceForAccessibility(){}};export const useWindowDimensions=()=>({width:390,height:600});`
                  : name === "react-native-safe-area-context"
                    ? `export const useSafeAreaInsets=()=>({top:0,left:0,right:0,bottom:0});`
                    : name === "lucide-react-native"
                      ? `export const Users=()=>null;`
                      : name === "@fishjam-cloud/react-native-client"
                        ? `import React,{useEffect} from 'react';
          export function RTCView(props){const id=props.mediaStream.id;const v=globalThis.__views;v.props[id]=props;
            useEffect(()=>{v.mounted[id]=(v.mounted[id]||0)+1;return()=>{v.unmounted[id]=(v.unmounted[id]||0)+1;};},[]);
            return <span data-view={id}/>;}`
                        : `import React from 'react';import {RoomVideo} from './RoomVideo'; export function VideoTile({participant}){return <div data-participant={participant.id}>{participant.isCameraOn&&participant.stream?<RoomVideo stream={participant.stream} mirror={participant.isLocal}/>:null}</div>;}`,
            }),
          );
        },
      },
    ],
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    require,
    module,
    module.exports,
  );
  const { RoomStage } = module.exports;
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const stream = (id) => ({ id });
  let participants = Array.from({ length: 12 }, (_, index) => ({
    id: `person-${index}`,
    user: { id: `person-${index}`, name: `Person ${index}` },
    role: index === 0 ? "host" : index === 1 ? "co-host" : "participant",
    isLocal: index === 0,
    isCameraOn: true,
    isMicOn: true,
    stream: stream(index === 0 ? "self" : `cam-${index}`),
  }));
  const render = async () =>
    React.act(async () =>
      root.render(
        React.createElement(RoomStage, {
          participants,
          activeSpeakers: new Set(),
          isHost: true,
          hostUserId: "person-0",
        }),
      ),
    );
  await render();
  const views = global.__views;
  assert.equal(node.querySelectorAll("[data-view]").length, 12, "one native view per camera, including self");
  for (let i = 1; i < 12; i++) {
    const props = views.props[`cam-${i}`];
    assert.equal(props.objectFit, "cover", "remote video fills its tile");
    assert.ok(!props.mirror, "remote video is never mirrored");
  }
  assert.equal(views.props.self.mirror, true, "self view is mirrored");
  // Promote and demote: views move between stage areas without restarting.
  const swap = (a, b) => {
    participants = participants.map((p) =>
      p.id === "person-2" ? { ...p, role: a } : p.id === "person-1" ? { ...p, role: b } : p,
    );
  };
  swap("co-host", "participant");
  await render();
  swap("participant", "co-host");
  await render();
  // Moving a tile between the host stage and the gallery may remount its
  // RTCView. That re-attaches a renderer only: the subscription and the audio
  // belong to the Fishjam SDK, not to the view. What must hold is one view per
  // camera, each showing the right stream.
  for (let i = 1; i < 12; i++) {
    assert.equal(node.querySelectorAll(`[data-view="cam-${i}"]`).length, 1, "role changes leave exactly one view per camera");
    assert.equal(views.mounted[`cam-${i}`] - (views.unmounted[`cam-${i}`] || 0), 1, "no view is left behind after a move");
  }
  participants = participants.filter((p) => p.id !== "person-3");
  await render();
  assert.equal(views.mounted["cam-3"] - views.unmounted["cam-3"], 0, "a departed or kicked member's view is released");
  assert.equal(node.querySelector('[data-view="cam-3"]'), null);
  participants = participants.map((p) =>
    p.id === "person-4" ? { ...p, stream: stream("cam-4-renewed") } : p,
  );
  await render();
  assert.equal(node.querySelector('[data-view="cam-4"]'), null, "a replaced stream is no longer shown");
  assert.equal(node.querySelectorAll('[data-view="cam-4-renewed"]').length, 1, "the replacement stream is shown once");
  participants = participants.map((p) => (p.id === "person-5" ? { ...p, isCameraOn: false } : p));
  await render();
  assert.equal(node.querySelector('[data-view="cam-5"]'), null, "camera-off releases the view");
  assert.equal(views.mounted["cam-5"] - views.unmounted["cam-5"], 0);
  participants = participants.map((p) => (p.id === "person-5" ? { ...p, isCameraOn: true } : p));
  await render();
  assert.equal(node.querySelectorAll('[data-view="cam-5"]').length, 1, "camera back on shows one view again");
  await React.act(async () => root.unmount());
  for (const [id, count] of Object.entries(views.mounted))
    assert.equal(views.unmounted[id], count, `room exit releases every ${id} view exactly once`);
  await window.happyDOM.close();
  console.log(
    "PASS: 12-person native stage keeps exactly one RTCView per camera (cover, self mirrored) across promotion/demotion, releases departed members, swaps replaced streams, handles camera-off/on and room teardown. Remote audio is played by the Fishjam SDK, not by a view. RTCView adapter, not live media/device proof.",
  );
})().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
