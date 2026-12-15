import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createFailedImageSourceStore,
  createMapAvatarStore,
  createMapClusterStore,
  createMapIconSourceStore,
  createMemberMapStore,
  createMemberMapWebStore,
  createRoundedMapMarkerStore,
} from "./member-map-stores.ts";

test("two native maps keep separate clocks and marker bitmaps", () => {
  const first = createMemberMapStore<{ uri: string }>(1000);
  const second = createMemberMapStore<{ uri: string }>(2000);
  const icon = { uri: "a" };
  first.getState().registerIcon("member:1", icon);
  first.getState().setNow(1500);
  assert.deepEqual(first.getState().icons, { "member:1": icon });
  assert.deepEqual(second.getState().icons, {});
  assert.equal(first.getState().now, 1500);
  assert.equal(second.getState().now, 2000);
});

test("registering the same bitmap or clearing a missing one keeps the icon record", () => {
  const store = createMemberMapStore<{ uri: string }>(0);
  const icon = { uri: "a" };
  store.getState().registerIcon("event:1", icon);
  const before = store.getState().icons;
  store.getState().registerIcon("event:1", icon);
  store.getState().registerIcon("event:2", null);
  assert.equal(store.getState().icons, before);
  store.getState().registerIcon("event:1", null);
  assert.deepEqual(store.getState().icons, {});
});

test("two cluster layers keep separate zoom and selection; pruning drops only departed members", () => {
  const first = createMapClusterStore(12);
  const second = createMapClusterStore(3);
  first.getState().setSelectedIds(["a", "b", "c"]);
  first.getState().setZoom(14);
  assert.deepEqual(second.getState().selectedIds, []);
  assert.equal(second.getState().zoom, 3);
  const selection = first.getState().selectedIds;
  first.getState().pruneSelectedIds(new Set(["a", "b", "c", "d"]));
  assert.equal(first.getState().selectedIds, selection);
  first.getState().pruneSelectedIds(new Set(["a", "c"]));
  assert.deepEqual(first.getState().selectedIds, ["a", "c"]);
  assert.equal(first.getState().zoom, 14);
});

test("web map content, icon loaders, avatars and markers are independent per instance", () => {
  const webA = createMemberMapWebStore(10);
  const webB = createMemberMapWebStore(20);
  webA.getState().setSettingsOpen(true);
  assert.equal(webB.getState().settingsOpen, false);
  assert.equal(webB.getState().now, 20);

  const iconA = createMapIconSourceStore();
  const iconB = createMapIconSourceStore();
  iconA.getState().setSource("data:a");
  assert.equal(iconB.getState().source, null);

  const avatarA = createMapAvatarStore();
  const avatarB = createMapAvatarStore();
  avatarA.getState().setFailed(true);
  assert.equal(avatarB.getState().failed, false);

  const imageA = createFailedImageSourceStore();
  const imageB = createFailedImageSourceStore();
  imageA.getState().setFailedSource("https://cdn.test/a.jpg");
  assert.equal(imageB.getState().failedSource, null);

  const markerA = createRoundedMapMarkerStore();
  const markerB = createRoundedMapMarkerStore();
  markerA.getState().setFailedSource("https://cdn.test/flyer.jpg");
  assert.equal(markerB.getState().failedSource, null);
  assert.equal(markerB.getState().container, null);
});
