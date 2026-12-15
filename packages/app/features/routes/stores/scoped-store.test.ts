/**
 * node --test packages/app/features/routes/stores/scoped-store.test.ts
 *
 * Route screens and list rows that used component state now keep it in a
 * per-instance zustand store. Two mounted copies must not see each other's
 * state, a remount must start fresh, and children reading through the
 * Provider must see their own parent's instance.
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
const { useStore } = await import("zustand");
const { createScopedStore, fieldSetter } = await import("./scoped-store.ts");
type Setter<T> = import("./scoped-store.ts").Setter<T>;

interface DraftState {
  text: string;
  count: number;
  setText: Setter<string>;
  setCount: Setter<number>;
}

const draftStore = createScopedStore<DraftState>(
  (set) => ({
    text: "",
    count: 0,
    setText: fieldSetter(set, "text"),
    setCount: fieldSetter(set, "count"),
  }),
  "draftStore",
);

const h = React.createElement;
const setters: Record<string, DraftState> = {};

function Label({ id }: { id: string }) {
  const text = draftStore.useScoped((s) => s.text);
  return h("span", { "data-label": id }, text);
}

function Row({ id, seed }: { id: string; seed?: string }) {
  const store = draftStore.useCreate(seed ? { text: seed } : undefined);
  const text = useStore(store, (s) => s.text);
  const count = useStore(store, (s) => s.count);
  setters[id] = store.getState();
  return h(
    draftStore.Provider,
    { store },
    h("p", { "data-row": id }, `${text}:${count}`),
    h(Label, { id }),
  );
}

const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host as any);
const render = (el: unknown) => React.act(() => root.render(el as any));
const row = (id: string) =>
  host.querySelector(`[data-row="${id}"]`)?.textContent ?? null;
const label = (id: string) =>
  host.querySelector(`[data-label="${id}"]`)?.textContent ?? null;

after(() => {
  React.act(() => root.unmount());
  win.close();
});

test("two mounted instances keep independent state", async () => {
  await render(h("div", null, h(Row, { key: "a", id: "a" }), h(Row, { key: "b", id: "b" })));
  await React.act(() => setters.a.setText("draft A"));
  await React.act(() => setters.b.setCount((n) => n + 2));
  assert.equal(row("a"), "draft A:0");
  assert.equal(row("b"), ":2");
  assert.equal(label("a"), "draft A");
  assert.equal(label("b"), "");
});

test("the initial value applies once, like a component state initialiser", async () => {
  await render(h("div", null, h(Row, { key: "c", id: "c", seed: "first" })));
  assert.equal(row("c"), "first:0");
  await React.act(() => setters.c.setText("typed"));
  await render(h("div", null, h(Row, { key: "c", id: "c", seed: "second" })));
  assert.equal(row("c"), "typed:0");
});

test("unmount drops the instance and a remount starts fresh", async () => {
  await render(h("div", null, h(Row, { key: "d", id: "d" })));
  await React.act(() => setters.d.setText("left behind"));
  await render(h("div", null));
  await render(h("div", null, h(Row, { key: "d", id: "d" })));
  assert.equal(row("d"), ":0");
});

test("setters accept updater functions and skip no-op writes", () => {
  const store = draftStore.create({ count: 1 });
  let notified = 0;
  const unsubscribe = store.subscribe(() => {
    notified += 1;
  });
  store.getState().setCount((n) => n + 1);
  store.getState().setCount(2);
  unsubscribe();
  assert.equal(store.getState().count, 2);
  assert.equal(notified, 1);
});

test("reading the scoped store without a Provider fails loudly", async () => {
  const errors: unknown[] = [];
  const original = console.error;
  console.error = () => {};
  try {
    class Boundary extends React.Component<{ children?: unknown }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error: unknown) {
        errors.push(error);
      }
      render() {
        return this.state.failed ? null : (this.props.children as any);
      }
    }
    await render(h(Boundary, null, h(Label, { id: "orphan" })));
  } finally {
    console.error = original;
  }
  assert.match(String(errors[0]), /draftStore: missing Provider/);
});
