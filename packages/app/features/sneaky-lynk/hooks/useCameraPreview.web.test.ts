import { pathToFileURL } from "node:url";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { registerHooks } = createRequire(import.meta.url)("node:module");

// A minimal hook runtime: enough of React to run the real hook's effects,
// cleanups and external-store subscription in order.
type Slot = { deps?: unknown[]; value?: unknown; cleanup?: void | (() => void) };
let slots: Slot[] = [];
let cursor = 0;
let pending: Array<() => void> = [];
let dirty = false;
const changed = (a: unknown[] | undefined, b: unknown[]) => !a || b.some((d, i) => !Object.is(d, a[i]));
const fakeReact = {
  useRef(value: unknown) { const i = cursor++; return (slots[i] ??= { value: { current: value } }).value; },
  useCallback(fn: unknown, deps: unknown[]) {
    const i = cursor++;
    if (changed(slots[i]?.deps, deps)) slots[i] = { deps, value: fn };
    return slots[i].value;
  },
  useEffect(effect: () => void | (() => void), deps: unknown[]) {
    const i = cursor++;
    const old = slots[i];
    if (changed(old?.deps, deps)) pending.push(() => { if (typeof old?.cleanup === "function") old.cleanup(); slots[i] = { deps, cleanup: effect() }; });
  },
  useSyncExternalStore(subscribe: (notify: () => void) => () => void, getSnapshot: () => unknown) {
    const i = cursor++;
    slots[i] ??= { cleanup: subscribe(() => { dirty = true; }) };
    return getSnapshot();
  },
};
Reflect.set(globalThis, "__previewReact", fakeReact);
const vanillaUrl = pathToFileURL(createRequire(import.meta.url).resolve("zustand/vanilla")).href;
const hooks = registerHooks({ resolve(specifier: string, context: { parentURL?: string }, next: (s: string, c: unknown) => unknown) {
  if (specifier === "zustand/vanilla") return { url: vanillaUrl, shortCircuit: true };
  if (specifier === "../stores/camera-preview-store") return next(specifier + ".ts", context);
  if (specifier === "zustand" && context.parentURL?.includes("useCameraPreview.web.ts"))
    return { url: `data:text/javascript,${encodeURIComponent("export const useStore = (store, select) => globalThis.__previewReact.useSyncExternalStore(store.subscribe, () => select(store.getState()));")}`, shortCircuit: true };
  if (specifier === "react" && context.parentURL?.includes("useCameraPreview.web.ts"))
    return { url: `data:text/javascript,${encodeURIComponent("export const {useRef,useCallback,useEffect,useSyncExternalStore} = globalThis.__previewReact;")}`, shortCircuit: true };
  return next(specifier, context);
} });
after(() => hooks.deregister());

// Synthetic tab + camera. No real device, permission prompt or browser.
const visibilityListeners = new Set<() => void>();
const tab = { visibilityState: "visible" as "visible" | "hidden" };
Reflect.set(globalThis, "document", {
  get visibilityState() { return tab.visibilityState; },
  addEventListener: (_: string, fn: () => void) => { visibilityListeners.add(fn); },
  removeEventListener: (_: string, fn: () => void) => { visibilityListeners.delete(fn); },
});
type FakeTrack = EventTarget & { readyState: string; muted: boolean; stops: number; stop(): void };
const requests: Array<{ resolve: (stream: unknown) => void }> = [];
function camera() {
  const track = Object.assign(new EventTarget(), {
    readyState: "live", muted: false, stops: 0,
    stop(this: FakeTrack) { this.stops += 1; this.readyState = "ended"; },
  }) as FakeTrack;
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } };
}
Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
  mediaDevices: { getUserMedia: () => new Promise((resolve) => { requests.push({ resolve }); }) },
} });

const { useCameraPreview } = await import("./useCameraPreview.web.ts");

let enabled = true;
function render(): ReturnType<typeof useCameraPreview> {
  let result: ReturnType<typeof useCameraPreview>;
  do {
    dirty = false; cursor = 0; pending = [];
    result = useCameraPreview(enabled, "");
    for (const apply of pending) apply();
  } while (dirty);
  return result;
}
const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 0)); return render(); };
function setTab(state: "visible" | "hidden") {
  tab.visibilityState = state;
  for (const listener of [...visibilityListeners]) listener();
}
function reset() {
  for (const slot of slots) if (typeof slot?.cleanup === "function") slot.cleanup();
  slots = []; requests.length = 0; enabled = true; tab.visibilityState = "visible";
}

test("hiding the tab releases the camera; showing it again asks for the camera again", async () => {
  reset();
  render();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  const first = camera();
  requests[0].resolve(first.stream);
  assert.equal((await settle()).state, "ready");

  setTab("hidden");
  const hidden = render();
  assert.equal(first.track.stops, 1, "the device is released, not just hidden");
  assert.equal(hidden.stream, null);
  assert.equal(hidden.isReady(), false);
  assert.equal(requests.length, 1, "nothing is requested while hidden");

  setTab("visible");
  assert.equal(render().state, "requesting");
  await Promise.resolve();
  assert.equal(requests.length, 2);
  const second = camera();
  requests[1].resolve(second.stream);
  const back = await settle();
  assert.equal(back.state, "ready");
  assert.equal(back.stream, second.stream);
  assert.equal(second.track.stops, 0);
});

test("a camera turned off while the tab was hidden stays off on return", async () => {
  reset();
  render();
  await Promise.resolve();
  const first = camera();
  requests[0].resolve(first.stream);
  await settle();

  setTab("hidden");
  render();
  enabled = false;
  render();
  setTab("visible");
  const back = render();
  assert.equal(back.state, "off");
  assert.equal(requests.length, 1, "returning does not reopen a camera the member turned off");
});

test("a capture that resolves after the tab was hidden is stopped, never shown", async () => {
  reset();
  render();
  await Promise.resolve();
  setTab("hidden");
  render();
  const late = camera();
  requests[0].resolve(late.stream);
  const hidden = await settle();
  assert.equal(late.track.stops, 1);
  assert.equal(hidden.stream, null);
});

test("a tab that opens hidden does not touch the camera until it is shown", async () => {
  reset();
  tab.visibilityState = "hidden";
  assert.equal(render().state, "requesting");
  assert.equal(requests.length, 0);
  setTab("visible");
  render();
  await Promise.resolve();
  assert.equal(requests.length, 1);
});
