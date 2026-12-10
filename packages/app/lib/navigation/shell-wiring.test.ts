/**
 * The shell's wiring, read as source text.
 *
 * The layouts, the rail and the web chrome are TSX importing react-native,
 * expo-router and lucide, none of which `node --test` can load. What they
 * must do is still checkable: each rule below failed, or was absent, before
 * the adaptive shell existed. Geometry and policy are tested as real code in
 * the sibling files; this file only pins that the components USE them.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NAV_PHYSICAL_EDGE } from "../theme/layout.ts";

const APP = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(APP, path), "utf8");
const count = (source: string, needle: string | RegExp) =>
  source.split(needle).length - 1;

const LAYOUTS = [
  "features/routes/screens/(protected)/(tabs)/_layout.tsx",
  "features/routes/screens/(public)/(tabs)/_layout.tsx",
];
const SHELL = "components/adaptive-rail/AdaptiveTabsShell.tsx";
const RAIL = "components/adaptive-rail/AdaptiveRail.tsx";

test("the chrome's physical sides: rail right, drawer left", () => {
  assert.deepEqual(NAV_PHYSICAL_EDGE, { rail: "right", drawer: "left" });
});

test("both tab layouts share one shell, so signed-out tablets get the same handling", () => {
  for (const layout of LAYOUTS) {
    const src = read(layout);
    assert.equal(count(src, "<AdaptiveTabsShell"), 1, layout);
    assert.equal(count(src, "NativeTabs.Trigger"), 0, `${layout} declares its own tabs`);
    assert.equal(count(src, "<CenterButton"), 0, `${layout} draws its own Create`);
    assert.equal(count(src, "Platform.isPad"), 0, `${layout} has its own tablet branch`);
  }
});

test("the rail is a sibling of one always-mounted navigator, never a wrapper or an alternative", () => {
  const src = read(SHELL);
  assert.equal(count(src, "<NativeTabs\n"), 1, "exactly one NativeTabs element");
  assert.match(src, /hidden=\{surfaces\.rail\}/, "the bar is hidden by prop, not by unmounting");
  assert.doesNotMatch(src, /<AdaptiveRail[^>]*>[\s\S]*<NativeTabs\n/, "NativeTabs inside the rail");
  assert.doesNotMatch(src, /\?\s*\(?\s*<NativeTabs\n/, "NativeTabs behind a condition");
  assert.doesNotMatch(src, /<NativeTabs\n\s+key=/, "a key on NativeTabs would remount it");
  assert.ok(src.indexOf("<NativeTabs\n") < src.indexOf("<AdaptiveRail\n"));
});

test("the rail is on the physical right: the row is forced LTR and the rail is its last child", () => {
  const src = read(SHELL);
  assert.match(src, /flexDirection: "row", direction: "ltr"/);
  assert.match(src, /direction: I18nManager\.isRTL \? "rtl" : "ltr"/, "content keeps the locale's direction");
});

test("the tab bar and the rail are mutually exclusive in the shell", () => {
  const src = read(SHELL);
  assert.match(src, /\{surfaces\.rail \? \(\s*<AdaptiveRail/);
  assert.match(src, /\{surfaces\.tabBar \? \(/, "the Create overlay only exists with the bar");
});

test("one Create: a single overlay button, and a tab slot that cannot select", () => {
  const src = read(SHELL);
  assert.equal(count(src, "<CenterButton"), 1);
  assert.match(src, /disabled=\{isCreate\}/);
  assert.match(src, /tabPress: \(\) => \(isCreate \? onCreate\(\) : onDestinationPress\(entry\)\)/);
  assert.equal(count(src, "router.push"), 0, "the shell never navigates to Create behind the caller's back");
});

test("the Create button has a role and a name on native", () => {
  for (const file of ["components/center-button.native.tsx", "components/center-button.tsx"]) {
    const src = read(file);
    assert.match(src, /accessibilityRole="button"/, file);
    assert.match(src, /accessibilityLabel = "Create"/, file);
    assert.match(src, /accessibilityLabel=\{accessibilityLabel\}/, file);
  }
});

test("rail selection goes through the tab navigator, not an href", () => {
  const src = read(SHELL);
  assert.match(src, /railSelection\(navigation\.getRootState\(\), entry\.tab\)/);
  assert.equal(count(src, /router\.(navigate|replace|push)/), 0);
});

test("rail items are tabs with a name and a selected state; Create and Menu are named buttons", () => {
  const src = read(RAIL);
  assert.match(src, /accessibilityRole="tab"/);
  assert.match(src, /accessibilityState=\{\{ selected \}\}/);
  assert.match(src, /accessibilityRole="tablist"/);
  assert.match(src, /accessibilityLabel=\{menuButtonLabel\(menuAttentionCount\)\}/);
  assert.match(src, /accessibilityLabel=\{createEntry\.label\}/);
  assert.match(src, /railEdges\(insets\)/, "geometry comes from the tested function");
  assert.doesNotMatch(src, /BottomTabBarProps/);
});

test("the drawer is pinned to the physical left, in RTL too", () => {
  const src = read("features/navigation/app-drawer-host.tsx");
  assert.match(src, /drawerPosition=\{NAV_PHYSICAL_EDGE\.drawer\}/);
});

test("web chrome reads the registry and the theme accent, with no private copies", () => {
  for (const file of ["components/app-shell.web.tsx", "components/web-tab-bar.web.tsx"]) {
    const src = read(file);
    assert.match(src, /selectedEntryId\(/, `${file}: active state`);
    assert.match(src, /from "@dvnt\/app\/lib\/navigation\/registry"/, file);
    assert.equal(count(src, /href:\s*"/), 0, `${file} still hard-codes destinations`);
    assert.doesNotMatch(src, /const (ACCENT|CYAN|ACTIVE) = "#/, `${file} hard-codes the accent`);
    assert.match(src, /= color\.cyan;/, file);
  }
});

test("the web shell keeps its breakpoints", () => {
  const src = read("components/app-shell.web.tsx");
  assert.match(src, /const isMobile = width < 768;/);
  assert.match(src, /const expanded = width >= 1024;/);
  assert.match(src, /const showAside = width >= 1280 && !!aside;/);
  assert.match(src, /const railW = expanded \? 244 : 78;/);
  assert.doesNotMatch(src, /useAdaptiveNavigationPlacement|useShellSurfaces/, "no rail policy on web");
});

test("the footer nav is labelled and the store marks are not offered as controls", () => {
  const src = read("features/screens/landing/sections/Footer.tsx");
  assert.match(src, /<Nav style=\{styles\.nav\} aria-label="Footer">/);
  const badge = src.slice(src.indexOf("function StoreBadge"), src.indexOf("export function Footer"));
  assert.match(badge, /aria-hidden/);
  assert.doesNotMatch(badge, /Pressable|onPress|accessibilityRole="button"/);
});

test("the unused BottomTabBarProps tab bars are gone", () => {
  assert.equal(existsSync(join(APP, "components/tab-bar")), false);
});
