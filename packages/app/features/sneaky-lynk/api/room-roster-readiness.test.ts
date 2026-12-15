import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { registerHooks } = createRequire(import.meta.url)("node:module");

// useRoomMembers runs for real: real React (react-dom on happy-dom) and its
// real per-call Zustand store. Only the roster subscription is replaced.
const requireHere = createRequire(import.meta.url);
const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url).href);
const dependencyPaths = [repoRoot, join(repoRoot, "apps/web"), ...(process.env.NODE_PATH || "").split(delimiter).filter(Boolean)];
const { Window } = await import(pathToFileURL(requireHere.resolve("happy-dom", { paths: dependencyPaths })).href);
const domWindow = new Window();
Object.assign(globalThis, { window: domWindow, document: domWindow.document, IS_REACT_ACT_ENVIRONMENT: true });
// One React and one Zustand for the hook and the renderer, from the workspace
// or CI's isolated tools (createRequire honors NODE_PATH; ESM alone does not).
const dependency = (name: string) => requireHere.resolve(name, { paths: dependencyPaths });
const React = requireHere(dependency("react"));
const { createRoot } = requireHere(dependency("react-dom/client"));
const sharedUrls: Record<string, string> = Object.fromEntries(["react", "zustand", "zustand/vanilla"].map((name) => [name, pathToFileURL(dependency(name)).href]));

let callbacks: any;
const subscriptions: any[] = [];
(globalThis as any).__rosterApi = { subscribeToMembers(_room: string, _change: unknown, options: any) {
  callbacks = options; subscriptions.push(options); return () => {};
} };
const url = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const mockApi = url('export const videoApi = globalThis.__rosterApi;');
const hooks = registerHooks({ resolve(specifier: string, context: any, next: any) {
  if (context.parentURL?.includes("useRoomMembers.ts") && specifier === "../../video/api") return { url: mockApi, shortCircuit: true };
  if (specifier in sharedUrls && !context.parentURL?.includes("/node_modules/")) return { url: sharedUrls[specifier], shortCircuit: true };
  return next(specifier, context);
} });
const { useRoomMembers } = await import("../hooks/useRoomMembers.ts");

type RosterArgs = Parameters<typeof useRoomMembers>;
let root: any = null;
let latest: ReturnType<typeof useRoomMembers>;
let renderCount = 0;
let args: RosterArgs;
function Probe({ hookArgs }: { hookArgs: RosterArgs }) {
  latest = useRoomMembers(...hookArgs);
  renderCount += 1;
  return null;
}
after(async () => {
  if (root) await React.act(async () => root.unmount());
  hooks.deregister();
  await domWindow.happyDOM.close();
});
/** Renders the hook with `next` (or the last arguments) and lets its effects settle. */
async function render(next?: RosterArgs): Promise<ReturnType<typeof useRoomMembers>> {
  if (next) args = next;
  await React.act(async () => root.render(React.createElement(Probe, { hookArgs: args })));
  return latest;
}
/** Delivers a subscription callback the way the network would, then re-reads the hook. */
async function deliver(run: () => void): Promise<ReturnType<typeof useRoomMembers>> {
  await React.act(async () => run());
  return latest;
}
async function reset() {
  if (root) await React.act(async () => root.unmount());
  root = createRoot(domWindow.document.createElement("div"));
  subscriptions.length = 0;
}

test("missing roster RPC never becomes a successful empty room; restoration recovers", async () => {
  await reset();
  assert.equal((await render(["room", "host", true])).ready, false);
  const failed = await deliver(() => callbacks.onError({ code: "PGRST202", status: 404 }));
  assert.equal(failed.error, true);
  assert.equal(failed.ready, false);
  const members = [{ userId: "host", status: "active" }, { userId: "guest", status: "active" }];
  assert.deepEqual(await deliver(() => callbacks.onSync(members)), { members, ready: true, error: false });
});

test("later polling failures preserve the last good roster and readiness", async () => {
  await reset(); await render(["room", "host", true]);
  const members = [{ userId: "host", status: "active" }];
  await deliver(() => callbacks.onSync(members));
  const result = await deliver(() => callbacks.onError(new Error("offline")));
  assert.equal(result.ready, true);
  assert.equal(result.members, members);
  assert.equal(result.error, true);
});

test("room/account switches and re-enabling wait for their own fresh snapshot", async () => {
  await reset(); await render(["room", "host", true]);
  const old = callbacks;
  await deliver(() => old.onSync([{ userId: "host" }]));
  assert.equal((await render(["other", "guest", true])).ready, false);
  assert.equal((await deliver(() => old.onSync([{ userId: "host" }]))).ready, false);
  assert.equal((await deliver(() => callbacks.onSync([{ userId: "guest" }]))).ready, true);
  await render(["other", "guest", false]);
  assert.equal((await render(["other", "guest", true])).ready, false);
});

for (const [description, nextRoom, nextUser] of [
  ["room only", "other", "host"],
  ["account only", "room", "guest"],
]) {
  test(`${description} changes discard stale members, errors and callbacks`, async () => {
    await reset(); await render(["room", "host", true]);
    const old = callbacks;
    await deliver(() => old.onSync([{ userId: "host" }]));
    await deliver(() => old.onError(new Error("old failure")));
    assert.deepEqual(await render([nextRoom, nextUser, true]), { members: [], ready: false, error: false });
    assert.deepEqual(await deliver(() => { old.onSync([{ userId: "stale" }]); old.onError(new Error("late failure")); }),
      { members: [], ready: false, error: false });
    const members = [{ userId: nextUser }];
    assert.deepEqual(await deliver(() => callbacks.onSync(members)), { members, ready: true, error: false });
  });
}

test("a redelivered roster array re-renders with its current contents", async () => {
  await reset(); await render(["room", "host", true]);
  const members: any[] = [{ userId: "host", status: "active", role: "co-host" }];
  await deliver(() => callbacks.onSync(members));
  members[0] = { ...members[0], role: "participant" };
  const before = renderCount;
  const result = await deliver(() => callbacks.onSync(members));
  assert.ok(renderCount > before, "the same array delivered again re-renders the room");
  assert.equal((result.members[0] as any).role, "participant");
});

test("two mounted rosters keep separate stores", async () => {
  await reset();
  const second = createRoot(domWindow.document.createElement("div"));
  let other: ReturnType<typeof useRoomMembers> | undefined;
  function OtherProbe() { other = useRoomMembers("room-b", "guest", true); return null; }
  await render(["room-a", "host", true]);
  const first = subscriptions[0];
  await React.act(async () => second.render(React.createElement(OtherProbe)));
  const secondSubscription = subscriptions[1];
  const members = [{ userId: "host", status: "active" }];
  await deliver(() => first.onSync(members));
  assert.deepEqual(latest, { members, ready: true, error: false });
  assert.deepEqual(other, { members: [], ready: false, error: false }, "the other roster is untouched");
  await deliver(() => secondSubscription.onError(new Error("offline")));
  assert.deepEqual(latest, { members, ready: true, error: false }, "a failure in one roster never reaches the other");
  assert.deepEqual(other, { members: [], ready: false, error: true });
  await React.act(async () => second.unmount());
});

// Both room screens render through harnesses that replace only server, account
// and media boundaries: scripts/lib/web-room-harness.cjs for the web room and
// scripts/lib/native-room-harness.cjs for the native route and useVideoRoom.
const requireScript = requireHere;
const { openRoomWindow } = requireScript("../../../../../scripts/lib/web-room-harness.cjs");
const { createNativeRoomHarness } = requireScript("../../../../../scripts/lib/native-room-harness.cjs");

// The stage keeps view choices in a persisted store (stores/room-view-store.ts).
// Its MMKV adapter pulls react-native internals the harness bundler cannot
// parse, so the room runs here with storage that keeps nothing.
const webStorageStub = {
  "@dvnt/app/lib/mmkv-zustand": "export const mmkv = { getString() {}, set() {}, remove() {} };\n" +
    "export const mmkvStorage = { getItem: () => null, setItem() {}, removeItem() {} };\n",
};

async function enterWebRoom(role = "host") {
  const h = await openRoomWindow({ extraBoundaries: webStorageStub });
  h.f.role = role;
  h.f.renderScreen();
  await h.waitFor(() => h.button("Join Lynk"), "web prejoin did not appear");
  await h.click("Join Lynk");
  await h.waitFor(() => h.window.document.querySelector('main[data-room-phase="connected"]'), "web room did not admit");
  await h.waitFor(() => h.f.membersSync, "web room did not subscribe to the roster");
  return h;
}
const webMain = (h: any) => h.window.document.querySelector("main");
const webStageTiles = (h: any) => h.window.document.querySelectorAll("[data-stage-card] [data-tile]").length;
const webRosterNotice = (h: any) => h.window.document.querySelector('[data-testid="lynk-roster-pending"]');

test("web room shows roster loading beside the stage until the roster arrives", async () => {
  const h = await enterWebRoom();
  try {
    const notice = webRosterNotice(h);
    assert.ok(notice, "admitted with no roster yet shows the loading status");
    assert.match(notice.textContent, /Connecting participants…/);
    assert.match(notice.textContent, /Your camera and microphone controls remain active below\./);
    assert.equal(webStageTiles(h), 1, "the stage still renders the local tile");
    assert.ok(h.button("Muted. Unmute"), "the mic control stays usable");
    assert.doesNotMatch(h.text(), /Just you here/, "an unknown roster is never reported as an empty room");
    h.f.deliverMembers([h.f.member("fixture-user", "host")]);
    await h.settle();
    assert.equal(webRosterNotice(h), null, "a delivered roster clears the loading status");
    assert.match(h.text(), /Just you here — invite someone to join\./, "a ready roster of one shows the alone state");
    h.f.deliverMembers([h.f.member("fixture-user", "host"), h.f.member("guest-b")]);
    await h.settle();
    assert.doesNotMatch(h.text(), /Just you here/, "a second participant ends the alone state");
    assert.equal(webStageTiles(h), 2);
    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});

test("web room shows a roster failure beside the stage and keeps publishing authority", async () => {
  const h = await enterWebRoom("participant");
  try {
    assert.equal(webMain(h).getAttribute("data-can-publish"), "true", "an admitted participant may publish before the roster arrives");
    h.f.failMembers();
    await h.settle();
    const notice = webRosterNotice(h);
    assert.ok(notice, "a roster failure keeps the status visible");
    assert.match(notice.textContent, /Couldn't load participants/);
    assert.match(notice.textContent, /Your camera and microphone controls remain active below\./);
    assert.equal(webStageTiles(h), 1, "the failure is shown with the stage, not instead of it");
    assert.equal(webMain(h).getAttribute("data-can-publish"), "true", "a roster failure does not revoke publishing");
    assert.doesNotMatch(h.text(), /Just you here/);
  } finally { await h.close(); }
});

test("web room publishes only when admitted with a publisher role", async () => {
  const pending = await openRoomWindow({ extraBoundaries: webStorageStub });
  try {
    pending.f.deferJoin = true;
    pending.f.renderScreen();
    await pending.waitFor(() => pending.button("Join Lynk"));
    await pending.click("Join Lynk");
    await pending.waitFor(() => pending.f.pendingJoins.length === 1);
    assert.equal(webMain(pending).getAttribute("data-can-publish"), "false", "no publishing before admission");
    assert.equal(pending.f.broadcastArgs.canPublish, false, "the transport is not asked to publish before admission");
  } finally { await pending.close(); }
  // Every joiner is a publisher on the conference (docs/adr/005); a grant for a
  // role that cannot publish is refused, so no conference is mounted for it.
  const refused = await openRoomWindow();
  try {
    refused.f.role = "listener";
    refused.f.renderScreen();
    await refused.waitFor(() => refused.button("Join Lynk"));
    await refused.click("Join Lynk");
    await refused.waitFor(() => /Couldn't join this Lynk/.test(refused.text()), "a listener grant is refused");
    assert.equal(refused.window.document.querySelector('main[data-room-phase="connected"]'), null);
    assert.equal(refused.f.broadcastArgs.roomId, undefined, "no conference for a refused grant");
  } finally { await refused.close(); }
  // A roster demotion takes publishing away from an admitted participant.
  const member = await enterWebRoom("participant");
  try {
    assert.equal(webMain(member).getAttribute("data-can-publish"), "true");
    assert.equal(member.f.broadcastArgs.canPublish, true);
    member.f.deliverMembers([member.f.member("fixture-user", "listener")]);
    await member.waitFor(
      () => webMain(member).getAttribute("data-can-publish") === "false" && member.f.broadcastArgs.canPublish === false,
      "a roster demotion revokes publishing",
    );
  } finally { await member.close(); }
});

test("web stage keeps one tile per keyed card across reordering", async () => {
  const h = await enterWebRoom();
  try {
    const roster = (zRole: string) => [h.f.member("fixture-user", "host"), h.f.member("guest-a"), h.f.member("guest-z", zRole)];
    h.f.deliverMembers(roster("participant"));
    await h.settle();
    const doc = h.window.document;
    const order = () => [...doc.querySelectorAll("[data-stage-card]")].map((card: any) => card.getAttribute("data-stage-card"));
    assert.deepEqual(order(), ["local", "guest-a", "guest-z"]);
    for (const card of doc.querySelectorAll("[data-stage-card]")) assert.equal(card.querySelectorAll("[data-tile]").length, 1, "each card mounts exactly one tile");
    const before = { a: doc.querySelector('[data-stage-card="guest-a"]'), z: doc.querySelector('[data-stage-card="guest-z"]') };
    const tilesBefore = { a: before.a.querySelector("[data-tile]"), z: before.z.querySelector("[data-tile]") };
    // Promoting guest-z to co-host moves it ahead of guest-a.
    h.f.deliverMembers(roster("co-host"));
    await h.settle();
    assert.deepEqual(order(), ["local", "guest-z", "guest-a"]);
    assert.equal(doc.querySelector('[data-stage-card="guest-a"]'), before.a, "guest-a keeps its card");
    assert.equal(doc.querySelector('[data-stage-card="guest-z"]'), before.z, "guest-z keeps its card");
    assert.equal(before.a.querySelector("[data-tile]"), tilesBefore.a, "guest-a's tile is not remounted");
    assert.equal(before.z.querySelector("[data-tile]"), tilesBefore.z, "guest-z's tile is not remounted");
    for (const card of doc.querySelectorAll("[data-stage-card]")) assert.equal(card.querySelectorAll("[data-tile]").length, 1);
  } finally { await h.close(); }
});

// The room's roster subscription (useVideoRoom) reports failures; the screen's presence feed does not.
const nativeRoster = (h: any) => h.activeMemberSubscriptions().filter((entry: any) => typeof entry.options?.onError === "function");
async function enterNativeRoom() {
  const h = await createNativeRoomHarness();
  await h.render();
  await h.press("Join Lynk");
  assert.ok(h.f.callsTo("videoApi.joinRoom").length === 1, "native room requested admission");
  return h;
}
const nativeStageTile = (h: any) => h.query("user_account-a, you, participant, camera off, microphone muted");

test("native room shows roster loading and failure above a live stage and controls", async () => {
  const h = await enterNativeRoom();
  try {
    assert.match(h.text(), /Connecting participants… Waiting for the room's participant list\./, "admitted without a roster shows the loading status");
    assert.match(h.text(), /Your camera and microphone controls remain active below\./);
    assert.ok(nativeStageTile(h), "the stage keeps the local tile while the roster loads");
    assert.ok(h.has("Unmute microphone") && h.has("Leave room"), "the controls stay mounted");
    assert.equal(nativeRoster(h).length, 1);
    for (const subscription of nativeRoster(h)) await h.act(() => subscription.options.onError(new Error("fixture roster unavailable")));
    assert.match(h.text(), /Couldn't load participants\. We're retrying automatically; other people may not appear yet\./);
    assert.match(h.text(), /Your camera and microphone controls remain active below\./);
    assert.ok(nativeStageTile(h), "the stage stays during a roster failure");
    // The mic control reaches the room's mic toggle and the transport.
    const before = h.f.callsTo("media.setMicEnabled").length;
    await h.press("Unmute microphone");
    assert.deepEqual(h.f.callsTo("media.setMicEnabled").slice(before).map((call: any) => call.args), [[true]], "Unmute reaches the transport");
    const self = { userId: "profile-account-a", role: "participant", status: "active", displayName: "User account-a", username: "user_account-a" };
    for (const subscription of nativeRoster(h)) await h.act(() => subscription.options.onSync([self]));
    assert.doesNotMatch(h.text(), /Connecting participants|Couldn't load participants|remain active below/, "a delivered roster clears the status");
  } finally { await h.dispose(); }
});

test("native room measures the space above the dock and sizes the stage with it", async () => {
  const h = await enterNativeRoom();
  try {
    const rows = [{ userId: "profile-account-a", role: "participant", status: "active", username: "user_account-a" },
      ...Array.from({ length: 14 }, (_, i) => ({ userId: "guest-" + i, role: "participant", status: "active", username: "guest" + i, displayName: "Guest " + i }))];
    for (const subscription of nativeRoster(h)) await h.act(() => subscription.options.onSync(rows));
    assert.ok(h.query("Leave room"), "the dock stays below the stage");
    // Only the room's stage container is measured here, so the stage can only
    // learn the height from the room passing it down.
    const stageContainer = (node: any) => node.getAttribute("data-testid") !== "lynk-native-stage" && !!node.querySelector('[data-testid="lynk-native-stage"]');
    assert.equal(await h.fireLayout({ height: 2400, match: stageContainer }), 1, "the room measures one stage container");
    // 15 people on a phone default to Speaker; Grid is the view that pages.
    await h.press("View: Speaker");
    await h.press("Grid");
    // The stage pages its tiles (layout module), so the page band is how a
    // short stage shows it holds more people than fit.
    // A phone Grid page holds 8 at any height (07-handoff 4.2); tile sizes per
    // stage box are covered in room-layout.test.ts.
    assert.match(h.text(), /People 1 to 8 of 15/, "a tall measured stage pages 15 people by 8");
    await h.fireLayout({ height: 260, match: stageContainer });
    assert.match(h.text(), /People 1 to \d+ of 15/, "a short measured stage still pages: " + (h.text().match(/People[^A-Z]*of 15/)?.[0] ?? h.text().slice(0, 200)));
    assert.ok(h.query("Next page"), "page buttons stay reachable on a short stage");
  } finally { await h.dispose(); }
});

test("useVideoRoom keeps roster readiness only for the admission it belongs to", async () => {
  const h = await createNativeRoomHarness();
  try {
    const hook = await h.renderHook({ roomId: h.f.roomId });
    assert.equal(hook.current().rosterReady, false);
    assert.equal(hook.current().canPublish, false, "no publishing before admission");
    await h.act(() => hook.current().join());
    const first = nativeRoster(h).at(-1);
    assert.equal(hook.current().canPublish, true, "an admitted participant may publish");
    assert.equal(hook.current().rosterReady, false, "admission alone is not a ready roster");
    await h.act(() => first.options.onSync([{ userId: "profile-account-a", role: "participant", status: "active" }]));
    assert.equal(hook.current().rosterReady, true);
    await h.act(() => first.options.onError(new Error("offline")));
    assert.equal(hook.current().rosterReady, true, "a later refresh failure keeps the last good roster");
    assert.equal(hook.current().rosterError, true);

    // A rejoin on the same account waits for its own roster; the previous join's late snapshot does not count.
    const pendingJoin = h.deferred();
    h.joinWith(() => pendingJoin.promise);
    let rejoin: any;
    await h.act(() => { rejoin = hook.current().join(); });
    assert.equal(hook.current().rosterReady, false, "a rejoin starts without a ready roster");
    await h.act(() => first.options.onSync([{ userId: "profile-account-a", role: "participant", status: "active" }]));
    assert.equal(hook.current().rosterReady, false, "the earlier join's late roster is ignored");
    await h.act(async () => { pendingJoin.resolve(h.f.joinResponse(h.f.roomId, false)); await rejoin; });
    h.joinWith((request: any) => h.f.joinResponse(request.roomId, request.anonymous));
    const rejoined = nativeRoster(h).at(-1);
    assert.notEqual(rejoined, first);
    await h.act(() => rejoined.options.onSync([{ userId: "profile-account-a", role: "participant", status: "active" }]));
    assert.equal(hook.current().rosterReady, true, "the rejoin's own roster is ready");

    // Another account: the old admission's roster no longer counts.
    await h.setAccount("account-b");
    assert.equal(hook.current().rosterReady, false, "a different account is not ready on the old roster");
    assert.equal(hook.current().rosterError, false);
    assert.equal(hook.current().canPublish, false, "a different account cannot publish on the old admission");
    await h.act(() => rejoined.options.onSync([{ userId: "profile-account-a", role: "participant", status: "active" }]));
    assert.equal(hook.current().rosterReady, false, "the old admission's late roster is ignored");

    // The new account's first roster failure is not a ready roster.
    await h.act(() => hook.current().join());
    const second = nativeRoster(h).at(-1);
    assert.notEqual(second, first);
    await h.act(() => second.options.onError(new Error("offline")));
    assert.equal(hook.current().rosterReady, false, "a failure before any roster is not ready");
    assert.equal(hook.current().rosterError, true);
    await h.act(() => second.options.onSync([{ userId: "profile-account-b", role: "participant", status: "active" }]));
    assert.equal(hook.current().rosterReady, true);

    // Returning to the first account does not revive its admission.
    await h.setAccount("account-a");
    assert.equal(hook.current().rosterReady, false, "switching back does not revive the earlier roster");
    assert.equal(hook.current().canPublish, false);
    await hook.unmount();
  } finally { await h.dispose(); }
});
