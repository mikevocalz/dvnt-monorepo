import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { fileURLToPath, URL } from "node:url";

// The production report module, with only its two service imports swapped:
// the Supabase client and the signed-in account lookup. The fake client
// records every way a report could reach other people (realtime channels,
// edge functions, RPCs) so a test can prove none of them is used.
const load = createRequire(import.meta.url);
const { registerHooks } = load("node:module");
type Call = [string, ...unknown[]];
const service = {
  calls: [] as Call[],
  reporter: "auth-reporter" as string | null,
  insertError: null as null | { message: string },
  throwOnInsert: false,
};
(globalThis as any).__reportService = service;
const client = {
  from: (table: string) => ({
    insert: async (row: unknown) => {
      service.calls.push(["insert", table, row]);
      if (service.throwOnInsert) throw new Error("SECRET network failure");
      return { error: service.insertError };
    },
  }),
  channel: (...args: unknown[]) => { service.calls.push(["channel", ...args]); return { send: () => service.calls.push(["send"]), subscribe: () => {} }; },
  functions: { invoke: (...args: unknown[]) => { service.calls.push(["invoke", ...args]); return Promise.resolve({}); } },
  rpc: (...args: unknown[]) => { service.calls.push(["rpc", ...args]); return Promise.resolve({}); },
};
(globalThis as any).__reportClient = client;
const dataUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const hooks = registerHooks({
  resolve(specifier: string, context: any, next: any) {
    if (context.parentURL?.endsWith("/api/report-room.ts")) {
      if (specifier === "@dvnt/app/lib/supabase/client") return { url: dataUrl("export const supabase = globalThis.__reportClient;"), shortCircuit: true };
      if (specifier === "@dvnt/app/lib/api/auth-helper") return { url: dataUrl("export const getCurrentUserAuthId = async () => globalThis.__reportService.reporter;"), shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { reportLynkRoom } = await import("./report-room.ts");
after(() => hooks.deregister());

function reset() {
  service.calls = [];
  service.reporter = "auth-reporter";
  service.insertError = null;
  service.throwOnInsert = false;
}
const quiet = async <T>(run: () => Promise<T>) => {
  const original = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = original; }
};

test("a report files one reports_video_rooms row as the signed-in account and nothing else", async () => {
  reset();
  assert.deepEqual(await reportLynkRoom({ roomId: "room-7", roomTitle: "Friday friends" }), { ok: true });
  assert.deepEqual(service.calls, [["insert", "reports_video_rooms", {
    room_id: "room-7",
    reporter_id: "auth-reporter",
    reason: "in_room_report",
    details: "Reported from active Lynk room: Friday friends",
  }]], "only the report insert; no channel, broadcast, RPC or edge function");
});

test("a signed-out reporter writes no row", async () => {
  reset();
  service.reporter = null;
  assert.deepEqual(await reportLynkRoom({ roomId: "room-7", roomTitle: "t" }), { ok: false, reason: "signed_out" });
  assert.deepEqual(service.calls, []);
});

test("a refused or failed insert reports a plain failure without server text", async () => {
  reset();
  service.insertError = { message: "SECRET row-level security detail" };
  const refused = await quiet(() => reportLynkRoom({ roomId: "room-7", roomTitle: "t" }));
  assert.deepEqual(refused, { ok: false, reason: "failed" });
  service.insertError = null;
  service.throwOnInsert = true;
  const thrown = await quiet(() => reportLynkRoom({ roomId: "room-7", roomTitle: "t" }));
  assert.deepEqual(thrown, { ok: false, reason: "failed" });
  assert.doesNotMatch(JSON.stringify([refused, thrown]), /SECRET/);
  assert.deepEqual(service.calls.map(([kind]) => kind), ["insert", "insert"]);
});

// ── Header: every role gets one wide Report control and one overflow item ──
// RoomHeader rendered with happy-dom; React and Zustand load from the test
// dependencies, and lucide icons are its only other import.
const probeDeps = process.env.LYNK_PROBE_DEPS;
const dep = (name: string) => load(probeDeps ? load.resolve(name, { paths: [probeDeps] }) : name);
const depPath = (name: string) => (probeDeps ? load.resolve(name, { paths: [probeDeps] }) : load.resolve(name));

async function mountHeader() {
  const { Window } = dep("happy-dom");
  const window = new Window({ url: "https://fixture.invalid/", width: 390, height: 844 });
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const React = dep("react");
  const { createRoot } = dep("react-dom/client");
  const bundle = await dep("esbuild").build({
    entryPoints: [fileURLToPath(new URL("../ui/web/room-header.tsx", import.meta.url))],
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
    tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    plugins: [{ name: "header-boundaries", setup(build: any) {
      build.onResolve({ filter: /^(react|react\/jsx-runtime|zustand|zustand\/vanilla)$/ }, ({ path }: any) => ({ path: depPath(path), external: true }));
      build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: "icons", namespace: "boundary" }));
      build.onLoad({ filter: /.*/, namespace: "boundary" }, () => ({ loader: "js", contents: ["ArrowLeft", "Flag", "Hand", "MoreHorizontal", "Settings2", "Share2", "Users", "Volume2", "VolumeX"].map((name) => `export const ${name} = () => null;`).join("\n") }));
    } }],
  });
  const module = { exports: {} as any };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(load, module, module.exports);
  const node = window.document.createElement("main");
  window.document.body.append(node);
  const root = createRoot(node);
  const calls: string[] = [];
  const handler = (name: string) => () => calls.push(name);
  const render = (isHost: boolean) => React.act(async () => root.render(React.createElement(module.exports.RoomHeader, {
    title: "Friday friends", connection: { label: "Connected", tone: "ready" }, isHost, participantCount: 4, raisedHandCount: 0,
    onBack: handler("back"), onShare: handler("share"), onParticipants: handler("participants"), onDevices: handler("devices"),
    onHandQueue: handler("hands"), onMuteAll: handler("muteAll"), onUnmuteAll: handler("unmuteAll"), onReport: handler("report"), onEvent: handler("event"),
  })));
  const click = (element: any) => React.act(async () => element.click());
  const close = async () => { await React.act(async () => root.unmount()); await window.happyDOM.close(); };
  return { node, calls, render, click, close };
}

test("hosts and guests both see Report this Lynk once wide and once in Room actions; each only asks to report", async () => {
  const header = await mountHeader();
  try {
    for (const isHost of [false, true]) {
      header.calls.length = 0;
      await header.render(isHost);
      const role = isHost ? "host" : "guest";
      const wide = [...header.node.querySelectorAll('button[aria-label="Report this Lynk"]')];
      assert.equal(wide.length, 1, `${role}: one wide Report control`);
      await header.click(wide[0]);
      assert.deepEqual(header.calls, ["report"], `${role}: the wide control calls onReport and nothing else`);
      const menuButton = header.node.querySelector('button[aria-label="Room actions"]');
      assert.ok(menuButton, `${role}: the phone overflow exists`);
      await header.click(menuButton);
      const menu = header.node.querySelector('[role="group"][aria-label="Room actions"]');
      assert.ok(menu, `${role}: the overflow opens`);
      const items = [...menu.querySelectorAll("button")].filter((b: any) => b.textContent === "Report this Lynk");
      assert.equal(items.length, 1, `${role}: one overflow Report item`);
      await header.click(items[0]);
      assert.deepEqual(header.calls, ["report", "report"], `${role}: the overflow item calls onReport and nothing else`);
      assert.ok(!header.node.querySelector('[role="group"][aria-label="Room actions"]'), `${role}: choosing Report closes the overflow`);
    }
  } finally {
    await header.close();
  }
});

// The room's dialog path (open, cancel, in-flight lock, failure copy, no room
// side effects) renders the full web room: scripts/test-lynk-room-wiring-dom.cjs.
