#!/usr/bin/env node
// Exercise the actual web and native Host Dashboard trees offline. The auth,
// query, API and routing boundaries are synthetic; no live drafts are read.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const dependencyPaths = (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean);
const resolve = (name) => require.resolve(name, { paths: [root, ...dependencyPaths] });
const { build, stop, transformSync } = require(resolve("esbuild"));

const webCreate = "packages/app/features/events/event-create.web.tsx";
const nativeCreate = "packages/app/features/routes/screens/(protected)/events/create.tsx";
for (const filename of [webCreate, nativeCreate]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  transformSync(source, { loader: "tsx" });
  assert.match(source, /router\.push\("(?:\/feed\/events\/host#saved-event-drafts|\/\(protected\)\/events\/host)"/);
  assert.match(source, />\s*Saved drafts\s*</);
}

const fixtures = {
  draftFixture: `
    export const fixture = {
      account: { id: 20, authId: "organizer-a" }, drafts: [],
      draftLoading: false, draftError: false, dashboardLoading: false,
      opens: [], navigations: [], retries: [], alerts: [], cacheKeys: [],
    };
    export const router = { push: (route) => fixture.navigations.push(route), back() {} };
  `,
  "solito/navigation": `import { router } from "draftFixture"; export const useRouter = () => router;`,
  "expo-router": `import { router } from "draftFixture"; export const useRouter = () => router;`,
  "@tanstack/react-query": `
    import { fixture } from "draftFixture";
    export const useQuery = ({ queryKey, enabled }) => {
      fixture.cacheKeys.push([queryKey, enabled]);
      if (queryKey[0] === "event-drafts") return {
        data: fixture.drafts, isLoading: fixture.draftLoading, isFetching: fixture.draftLoading, isError: fixture.draftError,
        refetch: () => fixture.retries.push("drafts"),
      };
      return { isLoading: fixture.dashboardLoading, isError: !fixture.dashboardLoading };
    };
  `,
  "@tanstack/react-virtual": `export const useVirtualizer = () => ({});`,
  "@dvnt/app/lib/api/privileged": `export const getHostDashboard = () => {};`,
  "@dvnt/app/lib/api/event-drafts": `
    import { fixture } from "draftFixture";
    export const eventDraftsApi = {
      async open(id) { fixture.opens.push(id); if (fixture.openError) throw Error("Fixture unavailable"); },
      async list() {},
    };
  `,
  "@dvnt/app/lib/stores/auth-store": `
    import { fixture } from "draftFixture"; export const useAuthStore = (fn) => fn({ user: fixture.account });
  `,
  "@dvnt/app/lib/stores/ui-store": `
    import { fixture } from "draftFixture";
    export const useUIStore = (fn) => fn({ showToast: (...args) => fixture.alerts.push(args) });
  `,
  "@dvnt/app/components/layout/detail-header": `export const DetailBackButton = () => null;`,
  "expo-image": `export const Image = () => null;`,
  "expo-web-browser": `export const openBrowserAsync = async () => {};`,
  "react-native-safe-area-context": `export const SafeAreaView = ({ children }) => <div>{children}</div>;`,
  "react-native": `
    import { fixture } from "draftFixture";
    export const View = ({ children }) => <div>{children}</div>;
    export const Text = ({ children }) => <span>{children}</span>;
    export const ScrollView = View;
    export const Pressable = ({ children, onPress }) => <button onClick={onPress}>{children}</button>;
    export const ActivityIndicator = ({ accessibilityLabel }) => <span>{accessibilityLabel}</span>;
    export const RefreshControl = () => null;
    export const StyleSheet = { create: (styles) => styles };
    export const Alert = { alert: (...args) => fixture.alerts.push(args) };
  `,
};
const icons = ["ArrowLeft", "Calendar", "ChevronDown", "ChevronRight", "FilePenLine", "Ticket", "Trash2", "TrendingUp"];
fixtures["lucide-react"] = fixtures["lucide-react-native"] = icons.map((name) => `export const ${name} = () => null;`).join("\n");

const entry = `
  import React, { act } from "react";
  import { createRoot } from "react-dom/client";
  import { fixture } from "draftFixture";
  import { HostScreen } from "./packages/app/features/events/host.web";
  import Native from "./packages/app/features/routes/screens/(protected)/events/host";
  export { act, fixture };
  export function mount(element, platform) {
    const root = createRoot(element);
    return { render: () => root.render(platform === "web" ? <HostScreen /> : <Native />), unmount: () => root.unmount() };
  }
`;

(async () => {
  // Bundled React's act scheduler uses one-shot MessageChannels. Close only
  // the channels allocated by this harness after all React work has settled.
  const MessageChannel = global.MessageChannel;
  const channels = [];
  global.MessageChannel = class extends MessageChannel {
    constructor() { super(); channels.push(this); }
  };
  const { Window } = await import(resolve("happy-dom"));
  const window = new Window({ url: "https://draft-fixture.invalid" });
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "dvnt-drafts-"));
  try {
    const outfile = path.join(work, "bundle.cjs");
    await build({
      stdin: { contents: entry, resolveDir: root, loader: "tsx" },
      bundle: true, platform: "node", format: "cjs", jsx: "automatic", outfile,
      nodePaths: dependencyPaths, tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
      plugins: [{
        name: "draft-fixtures",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path: id }) => {
            if (Object.hasOwn(fixtures, id)) return { path: id, namespace: "fixture" };
            if (id.startsWith("@dvnt/app/")) {
              const stem = path.join(root, "packages/app", id.slice(10));
              for (const ext of [".ts", ".tsx"]) if (fs.existsSync(stem + ext)) return { path: stem + ext };
            }
          });
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: id }) => ({
            contents: fixtures[id], loader: "tsx", resolveDir: root,
          }));
        },
      }],
    });
    const { act, fixture, mount } = require(outfile);
    for (const platform of ["web", "native"]) {
      const node = document.createElement("div");
      document.body.append(node);
      const app = mount(node, platform);
      const button = (label) => [...node.querySelectorAll("button")].find((el) => el.textContent.includes(label));
      const render = (state) => act(async () => { Object.assign(fixture, state); app.render(); });
      try {
        await render({ drafts: [], draftLoading: true });
        assert.match(node.textContent, /Loading saved drafts/);
        assert.doesNotMatch(node.textContent, /No saved drafts/);
        await render({ draftLoading: false, draftError: true });
        assert.match(node.textContent, /Couldn't load saved drafts/);
        assert.doesNotMatch(node.textContent, /No saved drafts/);
        await act(async () => button("Retry drafts").click());
        assert.equal(fixture.retries.at(-1), "drafts");
        await render({ draftError: false });
        assert.match(node.textContent, /No saved drafts yet/);
        await render({ drafts: [{ id: "draft-a", title: "Organizer rehearsal", updated_at: "2026-11-30" }] });
        assert.match(node.textContent, /Organizer rehearsal/);
        fixture.openError = true;
        const before = fixture.navigations.length;
        await act(async () => button("Organizer rehearsal").click());
        assert.equal(fixture.navigations.length, before);
        assert.ok(fixture.alerts.at(-1).includes("Couldn't open draft"));
        fixture.openError = false;
        await act(async () => button("Organizer rehearsal").click());
        assert.equal(fixture.opens.at(-1), "draft-a");
        assert.equal(fixture.navigations.at(-1), platform === "web" ? "/feed/events/create" : "/(protected)/events/create");
        assert.ok(fixture.cacheKeys.some(([key, enabled]) => enabled && key.join("/") === "event-drafts/20:organizer-a"));
        await render({ dashboardLoading: true });
        assert.match(node.textContent, /Organizer rehearsal/);
        await render({ dashboardLoading: false, account: null });
        assert.doesNotMatch(node.textContent, /Organizer rehearsal/);
        assert.ok(fixture.cacheKeys.some(([key, enabled]) => key[0] === "event-drafts" && !enabled));
        console.log(`PASS ${platform}: draft loading, empty/retry, resume, dashboard isolation, and account guard`);
      } finally {
        await act(async () => app.unmount());
        node.remove();
        fixture.account = { id: 20, authId: "organizer-a" };
      }
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    stop();
    window.close();
    for (const { port1, port2 } of channels) { port1.close(); port2.close(); }
    global.MessageChannel = MessageChannel;
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
