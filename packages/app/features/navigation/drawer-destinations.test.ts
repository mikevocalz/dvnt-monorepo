import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDrawerSections,
  drawerAvailableOn,
  drawerGestureEnabled,
  selectedDrawerRowId,
} from "./drawer-destinations.ts";

const NONE = { upcomingEvents: 0, upcomingPasses: 0, needsAttention: 0 };

test("hosting only appears for an account the server says can host", () => {
  const guest = buildDrawerSections({ canHost: false }, NONE);
  assert.equal(guest.some((s) => s.id === "hosting"), false);
  const host = buildDrawerSections({ canHost: true }, NONE);
  assert.equal(host.some((s) => s.id === "hosting"), true);
});

test("every row points at a route, and My Tickets is the first thing offered", () => {
  const sections = buildDrawerSections({ canHost: true }, NONE);
  const rows = sections.flatMap((s) => s.rows);
  assert.equal(rows[0].id, "my-tickets");
  for (const row of rows) {
    assert.ok(row.href.startsWith("/"), `${row.id} has no route`);
    assert.ok(row.label.length > 0, `${row.id} has no label`);
    assert.ok(row.icon, `${row.id} has no icon`);
  }
});

test("Game Night has a native drawer destination", () => {
  const rows = buildDrawerSections({ canHost: false }, NONE).flatMap((s) => s.rows);
  assert.deepEqual(
    rows.find((row) => row.id === "game-night"),
    { id: "game-night", label: "Game Night", icon: "gamepad", href: "/(protected)/game-night", detail: "Party card game" },
  );
});

test("the ticket detail distinguishes events from passes and never shows a bare number", () => {
  const detail = (counts: typeof NONE) =>
    buildDrawerSections({ canHost: false }, counts)[0].rows[0].detail;

  assert.equal(detail(NONE), undefined, "nothing to say when there is nothing");
  assert.equal(detail({ upcomingEvents: 1, upcomingPasses: 1, needsAttention: 0 }), "1 event · 1 pass");
  assert.equal(detail({ upcomingEvents: 2, upcomingPasses: 3, needsAttention: 0 }), "2 events · 3 passes");
});

test("an incoming transfer gets actionable words, not a count that reads as owned tickets", () => {
  const row = buildDrawerSections(
    { canHost: false },
    { upcomingEvents: 0, upcomingPasses: 0, needsAttention: 1 },
  )[0].rows[0];
  assert.equal(row.detail, "1 needs your attention");
  assert.equal(row.badge, 1);
});

test("drawer gestures yield to screens that own the horizontal swipe", () => {
  for (const path of [
    "/(protected)/checkout/review",
    "/(protected)/story/123",
    "/(protected)/camera",
    "/(protected)/call/room-1",
    "/(protected)/events/42/scanner",
    "/(protected)/events/create",
    "/(protected)/chat/9",
  ]) {
    assert.equal(drawerGestureEnabled(path), false, path);
  }
  assert.equal(drawerGestureEnabled("/(protected)/(tabs)/events"), true);
});

test("the drawer belongs to top-level surfaces, not to pushed screens", () => {
  assert.equal(drawerAvailableOn("/(protected)/(tabs)/index"), true);
  assert.equal(drawerAvailableOn("/(protected)/(tabs)/events"), true);
  assert.equal(drawerAvailableOn("/events"), true);
  assert.equal(drawerAvailableOn("/(protected)/events/my-tickets"), false);
  assert.equal(drawerAvailableOn("/(protected)/ticket/abc"), false);
});

test("an editor owns the horizontal swipe wherever its id sits in the path", () => {
  for (const path of [
    "/events/42/edit",
    "/(protected)/events/42/edit",
    "/events/edit/42",
    "/profile/edit",
    "/(protected)/edit-event/42",
  ]) {
    assert.equal(drawerGestureEnabled(path), false, path);
  }
  // "edit" must be a whole segment, not a substring of someone's handle.
  assert.equal(drawerGestureEnabled("/profile/editorial"), true);
});

const ALL_ROWS = buildDrawerSections({ canHost: true }, NONE).flatMap((section) => section.rows);

test("exactly one row is selected, and it is the deepest match", () => {
  const cases: [string, string | null][] = [
    // expo-router reports the pathname without groups; the href carries them.
    ["/events/my-tickets", "my-tickets"],
    ["/(protected)/events/my-tickets", "my-tickets"],
    ["/settings/membership", "membership"],
    ["/settings/purchases", "orders"],
    ["/settings/faq", "help"],
    ["/settings", "settings"],
    // A child screen with no row of its own keeps its parent selected.
    ["/settings/privacy", "settings"],
    ["/events/host", "host-dashboard"],
    ["/settings-other", null],
    ["/", null],
  ];
  for (const [pathname, expected] of cases) {
    assert.equal(selectedDrawerRowId(pathname, ALL_ROWS), expected, pathname);
  }
});

test("every row selects itself and nothing else", () => {
  for (const row of ALL_ROWS) {
    assert.equal(selectedDrawerRowId(row.href, ALL_ROWS), row.id, row.href);
  }
});
