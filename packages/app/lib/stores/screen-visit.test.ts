/**
 * node --test packages/app/lib/stores/screen-visit.test.ts
 *
 * A global store that holds one screen's UI state resets when the screen
 * mounts and when it unmounts, and a request started on one visit must not
 * write into a later one. scripts/test-screen-visit-dom.cjs runs the same
 * checks against the real Account, Host Bank & Verification and Organizer
 * Setup screens.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "http://localhost/" });
for (const k of ["window", "document", "HTMLElement", "Node", "navigator"]) {
  Object.defineProperty(globalThis, k, {
    value: k === "window" ? win : (win as any)[k],
    configurable: true,
    writable: true,
  });
}
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { create } = await import("zustand");
const { captureVisit, useScreenVisit } = await import("./screen-visit.ts");

interface FormState {
  visit: number;
  saving: boolean;
  draft: string;
  setSaving: (saving: boolean) => void;
  reset: () => void;
}

const useForm = create<FormState>((set) => ({
  visit: 0,
  saving: false,
  draft: "",
  setSaving: (saving) => set({ saving }),
  reset: () => set((s) => ({ visit: s.visit + 1, saving: false, draft: "" })),
}));

let release: (() => void) | null = null;
async function save() {
  const onThisVisit = captureVisit(useForm);
  useForm.getState().setSaving(true);
  await new Promise<void>((resolve) => {
    release = resolve;
  });
  if (onThisVisit()) useForm.getState().setSaving(false);
}

function Screen() {
  useScreenVisit(useForm);
  return null;
}

const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host as any);
const render = (el: unknown) => React.act(() => root.render(el as any));

after(() => {
  React.act(() => root.unmount());
  win.close();
});

test("mount and unmount both reset the store and start a new visit", async () => {
  useForm.setState({ saving: true, draft: "left over" });
  const before = useForm.getState().visit;
  await render(React.createElement(Screen));
  assert.equal(useForm.getState().visit, before + 1);
  assert.equal(useForm.getState().draft, "");
  useForm.setState({ draft: "typed" });
  await render(null);
  assert.equal(useForm.getState().visit, before + 2);
  assert.equal(useForm.getState().draft, "");
});

test("a request from a past visit does not write into the next one", async () => {
  await render(React.createElement(Screen));
  const first = save();
  const firstRelease = release!;
  await render(null);
  await render(React.createElement(Screen));
  const second = save();
  assert.equal(useForm.getState().saving, true);
  await React.act(async () => {
    firstRelease();
    await first;
  });
  assert.equal(useForm.getState().saving, true);
  await React.act(async () => {
    release!();
    await second;
  });
  assert.equal(useForm.getState().saving, false);
});
