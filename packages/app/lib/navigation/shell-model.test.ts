import assert from "node:assert/strict";
import test from "node:test";
import { POSTURE_FIXTURES } from "./posture-fixtures.ts";
import {
  menuButtonLabel,
  menuButtons,
  navigationBadges,
  selectedEntryId,
  shellSurfaces,
} from "./shell-model.ts";

test("the tab bar and the rail are never on screen together", () => {
  for (const { name, platform, placement } of POSTURE_FIXTURES) {
    for (const hasDrawer of [false, true]) {
      const surfaces = shellSurfaces({ placement, platform, hasDrawer });
      assert.ok(!(surfaces.tabBar && surfaces.rail), `${name}: both surfaces shown`);
      if (platform === "native") {
        assert.notEqual(surfaces.tabBar, surfaces.rail, `${name}: exactly one primary surface`);
      } else {
        assert.deepEqual(surfaces, { tabBar: false, rail: false, menu: hasDrawer ? "header" : null }, name);
      }
      if (surfaces.menu === "rail") assert.ok(surfaces.rail, `${name}: Menu in a rail that is not shown`);
    }
  }
});

test("the header and the rail never both draw a Menu button, and a member always has exactly one", () => {
  for (const { name, platform, placement } of POSTURE_FIXTURES) {
    const member = menuButtons(shellSurfaces({ placement, platform, hasDrawer: true }));
    assert.notEqual(member.header, member.rail, `${name}: exactly one Menu button`);

    const visitor = menuButtons(shellSurfaces({ placement, platform, hasDrawer: false }));
    assert.deepEqual(visitor, { header: false, rail: false }, `${name}: no drawer, no Menu`);
  }
  const tablet = POSTURE_FIXTURES.find((f) => f.name === "iPad full screen (1024 wide)");
  assert.ok(tablet);
  assert.deepEqual(
    menuButtons(shellSurfaces({ placement: tablet.placement, platform: "native", hasDrawer: true })),
    { header: false, rail: true },
  );
});

test("the Menu button announces what is waiting, the same in the header and the rail", () => {
  assert.equal(menuButtonLabel(0), "Menu");
  assert.equal(menuButtonLabel(3), "Menu, 3 items need your attention");
});

test("surfaces per posture, for a signed-in member", () => {
  const expected: Record<string, { tabBar: boolean; rail: boolean; menu: "header" | "rail" }> = {
    "iPhone portrait (390 wide)": { tabBar: true, rail: false, menu: "header" },
    "iPhone landscape (844 wide, 390 high)": { tabBar: true, rail: false, menu: "header" },
    "Android phone portrait (412 wide)": { tabBar: true, rail: false, menu: "header" },
    "Android phone landscape (915 wide, 412 high)": { tabBar: true, rail: false, menu: "header" },
    "Android phone in split-screen (412 wide)": { tabBar: true, rail: false, menu: "header" },
    "foldable cover screen (Android, 360 wide)": { tabBar: false, rail: true, menu: "rail" },
    "foldable unfolded (Android, 841 wide, vertical hinge)": { tabBar: false, rail: true, menu: "rail" },
    "iPad full screen (1024 wide)": { tabBar: false, rail: true, menu: "rail" },
    "iPad Split View third (320 wide)": { tabBar: false, rail: true, menu: "rail" },
    "Android tablet (600 wide)": { tabBar: false, rail: true, menu: "rail" },
    "web 320": { tabBar: false, rail: false, menu: "header" },
    "web 1440": { tabBar: false, rail: false, menu: "header" },
  };
  assert.deepEqual(POSTURE_FIXTURES.map((f) => f.name).sort(), Object.keys(expected).sort());
  for (const { name, platform, placement } of POSTURE_FIXTURES) {
    assert.deepEqual(shellSurfaces({ placement, platform, hasDrawer: true }), expected[name], name);
  }
});

test("a signed-out visitor has no drawer, so no Menu anywhere", () => {
  for (const { name, platform, placement } of POSTURE_FIXTURES) {
    assert.equal(shellSurfaces({ placement, platform, hasDrawer: false }).menu, null, name);
  }
});

const WEB = [
  { id: "home", path: "/feed", exact: true },
  { id: "events", path: "/events" },
  { id: "search", path: "/feed/search" },
  { id: "activity", path: "/notifications" },
  { id: "profile", path: "/feed/profile" },
] as const;

const MOBILE = [
  { id: "home", path: "/(protected)/(tabs)" },
  { id: "events", path: "/(protected)/(tabs)/events" },
  { id: "activity", path: "/(protected)/(tabs)/activity" },
  { id: "profile", path: "/(protected)/(tabs)/profile" },
] as const;

test("a nested route selects its destination", () => {
  assert.equal(selectedEntryId("/events/42", WEB), "events");
  assert.equal(selectedEntryId("/events", WEB), "events");
  assert.equal(selectedEntryId("/events/", WEB), "events");
  assert.equal(selectedEntryId("/events?tab=going", WEB), "events");
  assert.equal(selectedEntryId("/notifications", WEB), "activity");
});

test("exactly one entry is selected, and it is the deepest match", () => {
  assert.equal(selectedEntryId("/feed", WEB), "home");
  assert.equal(selectedEntryId("/feed/search", WEB), "search");
  assert.equal(selectedEntryId("/feed/profile", WEB), "profile");
  const overlapping = [
    { id: "settings", path: "/settings" },
    { id: "membership", path: "/settings/membership" },
  ] as const;
  assert.equal(selectedEntryId("/settings/membership/plans", overlapping), "membership");
  assert.equal(selectedEntryId("/settings/about", overlapping), "settings");
});

test("an exact entry does not claim its descendants, and a lookalike prefix is not a match", () => {
  assert.equal(selectedEntryId("/feed/create", WEB), null);
  assert.equal(selectedEntryId("/eventsmith", WEB), null);
  assert.equal(selectedEntryId("/somewhere/else", WEB), null);
});

test("expo-router (group) segments are ignored on both sides", () => {
  assert.equal(selectedEntryId("/events", MOBILE), "events");
  assert.equal(selectedEntryId("/(protected)/(tabs)/events", MOBILE), "events");
  assert.equal(selectedEntryId("/events/42", MOBILE), "events");
  assert.equal(selectedEntryId("/", MOBILE), "home");
  assert.equal(selectedEntryId("/(public)/(tabs)", MOBILE), "home");
});

test("the root only matches itself", () => {
  assert.equal(selectedEntryId("/settings", MOBILE), null);
  assert.equal(selectedEntryId("/search", MOBILE), null);
});

test("dynamic segments match any one segment", () => {
  const entries = [{ id: "member", path: "/profile/[username]" }] as const;
  assert.equal(selectedEntryId("/profile/ada", entries), "member");
  assert.equal(selectedEntryId("/profile", entries), null);
});

test("badges keep positive whole counts only", () => {
  const entries = [
    { id: "activity", badge: "activity" },
    { id: "messages", badge: "messages" },
    { id: "home" },
  ] as const;
  assert.deepEqual(navigationBadges(entries, { activity: 3.9, messages: 0 }), { activity: 3 });
  assert.deepEqual(navigationBadges(entries, { activity: Number.NaN, messages: undefined }), {});
  assert.deepEqual(navigationBadges(entries, { activity: -2, messages: 12 }), { messages: 12 });
});
