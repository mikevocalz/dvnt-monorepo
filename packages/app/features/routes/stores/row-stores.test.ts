/**
 * node --test packages/app/features/routes/stores/row-stores.test.ts
 *
 * These stores back components that render once per row or section (activity
 * invite buttons, host dashboard sections, pending-transfer cards, story video
 * previews) or screens that can be mounted twice at once (followers and
 * following). Each mounted copy used to own its own component state, so two
 * mounted copies must still be independent: pressing one row's button must not
 * put another row into its busy state.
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
const { activityInviteAcceptStore, activityCoOrgInviteStore } = await import(
  "./activity-store.ts"
);
const { hostDashboardSectionStore } = await import("./host-dashboard-store.ts");
const { myTicketsTransferCardStore } = await import("./my-tickets-store.ts");
const { storyCreateStore } = await import("./story-create-store.ts");
const { followListStore } = await import("./follow-list-store.ts");

type AnyScoped = {
  useCreate: () => {
    getState: () => Record<string, any>;
    subscribe: (fn: () => void) => () => void;
  };
};

const cases: Array<{
  name: string;
  store: AnyScoped;
  field: string;
  setter: string;
  value: unknown;
}> = [
  { name: "activity invite accept button", store: activityInviteAcceptStore, field: "loading", setter: "setLoading", value: true },
  { name: "activity co-host invite actions", store: activityCoOrgInviteStore, field: "loading", setter: "setLoading", value: "accept" },
  { name: "host dashboard section", store: hostDashboardSectionStore, field: "open", setter: "setOpen", value: true },
  { name: "pending transfer card", store: myTicketsTransferCardStore, field: "isActing", setter: "setIsActing", value: true },
  { name: "story video preview", store: storyCreateStore, field: "isPlaying", setter: "setIsPlaying", value: true },
  { name: "followers/following list", store: followListStore, field: "searchQuery", setter: "setSearchQuery", value: "sam" },
];

const h = React.createElement;
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host as any);

after(() => {
  React.act(() => root.unmount());
  win.close();
});

for (const c of cases) {
  test(`${c.name}: two mounted copies keep separate state`, async () => {
    const apis: Array<ReturnType<AnyScoped["useCreate"]>> = [];
    function Copy({ index }: { index: number }) {
      const api = c.store.useCreate();
      const value = useStore(api as any, (s: any) => s[c.field]);
      apis[index] = api;
      return h("i", { "data-copy": String(index) }, JSON.stringify(value));
    }
    await React.act(() =>
      root.render(h("div", null, h(Copy, { key: "0", index: 0 }), h(Copy, { key: "1", index: 1 }))),
    );
    const initial = apis[1].getState()[c.field];
    await React.act(() => apis[0].getState()[c.setter](c.value));
    const text = (i: number) =>
      host.querySelector(`[data-copy="${i}"]`)?.textContent;
    assert.equal(text(0), JSON.stringify(c.value));
    assert.equal(text(1), JSON.stringify(initial));
    assert.notEqual(apis[0], apis[1]);
    await React.act(() => root.render(h("div", null)));
  });
}
