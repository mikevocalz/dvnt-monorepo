import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildDrawerSections } from "../../features/navigation/drawer-destinations.ts";
import {
  NAV_REGISTRY,
  createEntryFor,
  destinationsFor,
  entriesFor,
  selectablePaths,
  type NavSurface,
} from "./registry.ts";
import { selectedEntryId } from "./shell-model.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const MOBILE_APP = join(ROOT, "apps/mobile/app");
const WEB_APP = join(ROOT, "apps/web/src/app");
const SURFACES: readonly NavSurface[] = ["tab", "rail", "web-rail", "web-tab"];

const ids = (entries: readonly { id: string }[]) => entries.map((entry) => entry.id);
const isGroup = (segment: string) => /^\(.*\)$/.test(segment);
const isDir = (path: string) => existsSync(path) && statSync(path).isDirectory();

/** expo-router: `/a/b` is `a/b.tsx` or `a/b/index.tsx`; group segments are literal directories. */
function mobileRouteFile(path: string): string | null {
  const base = join(MOBILE_APP, ...path.split("/").filter(Boolean));
  return [`${base}.tsx`, join(base, "index.tsx")].find((file) => existsSync(file)) ?? null;
}

/** Next: `/a/b` is `a/b/page.tsx`, reachable through any number of `(group)` directories. */
function webPageFile(path: string, dir = WEB_APP, rest = path.split("/").filter(Boolean)): string | null {
  if (rest.length === 0) {
    const page = join(dir, "page.tsx");
    if (existsSync(page)) return page;
  } else {
    const next = join(dir, rest[0]!);
    if (isDir(next)) {
      const found = webPageFile(path, next, rest.slice(1));
      if (found) return found;
    }
  }
  for (const child of readdirSync(dir)) {
    if (!isGroup(child) || !isDir(join(dir, child))) continue;
    const found = webPageFile(path, join(dir, child), rest);
    if (found) return found;
  }
  return null;
}

test("ids are unique", () => {
  assert.equal(new Set(ids(NAV_REGISTRY)).size, NAV_REGISTRY.length);
});

test("at most 5 tabs — the most a phone tab bar holds without an overflow item", () => {
  assert.ok(entriesFor("tab").length <= 5, `${entriesFor("tab").length} tabs`);
  assert.deepEqual(ids(entriesFor("tab")), ["home", "events", "create", "activity", "profile"]);
});

test("every mobile path is a route file under apps/mobile/app", () => {
  for (const entry of NAV_REGISTRY) {
    if (entry.paths.mobile === null) continue;
    assert.ok(mobileRouteFile(entry.paths.mobile), `${entry.id}: no route file for ${entry.paths.mobile}`);
  }
});

test("every web path is a page under apps/web/src/app", () => {
  for (const entry of NAV_REGISTRY) {
    if (entry.paths.web === null) continue;
    assert.ok(webPageFile(entry.paths.web), `${entry.id}: no page for ${entry.paths.web}`);
  }
});

test("an entry is only listed on a surface whose platform has its route", () => {
  for (const entry of NAV_REGISTRY) {
    for (const surface of entry.surfaces) {
      const platform = surface.startsWith("web") ? "web" : "mobile";
      assert.notEqual(entry.paths[platform], null, `${entry.id} is on ${surface} with no ${platform} route`);
    }
    assert.ok(entry.surfaces.length > 0, `${entry.id} is on no surface`);
  }
});

test("every native tab names a route that exists for members AND for guests", () => {
  const names = new Set<string>();
  for (const entry of entriesFor("tab")) {
    assert.ok(entry.tab, `${entry.id} has no tab route name`);
    assert.ok(!names.has(entry.tab), `${entry.tab} is used twice`);
    names.add(entry.tab);
    for (const group of ["(protected)", "(public)"]) {
      assert.ok(
        existsSync(join(MOBILE_APP, group, "(tabs)", `${entry.tab}.tsx`)),
        `${group}/(tabs)/${entry.tab}.tsx is missing`,
      );
    }
    assert.ok(entry.icon.sf && entry.icon.md, `${entry.id} needs SF and Material symbols for NativeTabs`);
  }
});

test("the rail lists exactly what the tab bar lists, in the same order", () => {
  assert.deepEqual(ids(entriesFor("rail")), ids(entriesFor("tab")));
  assert.deepEqual(ids(entriesFor("web-tab")), ids(entriesFor("tab")));
});

test("every surface has exactly one Create action and it is never a selectable destination", () => {
  for (const surface of SURFACES) {
    assert.equal(entriesFor(surface).filter((entry) => entry.kind === "create").length, 1, surface);
    assert.equal(createEntryFor(surface)?.label, "Create", surface);
    assert.ok(!ids(destinationsFor(surface)).includes("create"), surface);
  }
});

test("the web rail keeps its order", () => {
  assert.deepEqual(ids(destinationsFor("web-rail")), [
    "home", "events", "blog", "search", "activity", "messages", "game-night", "profile",
  ]);
});

test("the native primary navigation and the drawer never offer the same place twice", () => {
  const drawer = buildDrawerSections(
    { canHost: true },
    { upcomingEvents: 0, upcomingPasses: 0, needsAttention: 0 },
  ).flatMap((section) => section.rows);
  const primary = selectablePaths(entriesFor("rail"), "mobile");
  for (const row of drawer) {
    assert.equal(
      primary.find((entry) => selectedEntryId(entry.path, [{ id: row.id, path: row.href, exact: true }])),
      undefined,
      `${row.id} is also a rail destination`,
    );
  }
});

test("guests reach Home and Events; everything else asks them to sign in", () => {
  assert.deepEqual(ids(entriesFor("tab").filter((entry) => entry.auth === "guest")), ["home", "events"]);
});

test("each registry path selects its own entry, on both platforms", () => {
  for (const [platform, surface] of [["mobile", "rail"], ["web", "web-rail"], ["web", "web-tab"]] as const) {
    const entries = selectablePaths(destinationsFor(surface), platform);
    for (const entry of entries) {
      assert.equal(selectedEntryId(entry.path, entries), entry.id, `${surface}: ${entry.path}`);
    }
  }
});

test("a detail page lights its section on the web tab bar and rail", () => {
  for (const surface of ["web-tab", "web-rail"] as const) {
    const entries = selectablePaths(destinationsFor(surface), "web");
    assert.equal(selectedEntryId("/events/42", entries), "events", surface);
    assert.equal(selectedEntryId("/feed/create", entries), null, `${surface}: Create must not light Home`);
  }
});

/** Mirrors `isAppSurface` in apps/web/src/components/site-chrome.tsx. */
function appSurfaces(): string[] {
  const src = readFileSync(join(ROOT, "apps/web/src/components/site-chrome.tsx"), "utf8");
  const block = /const APP_SURFACES = \[([^\]]*)\]/.exec(src);
  assert.ok(block, "APP_SURFACES literal not found in site-chrome.tsx");
  return [...block[1]!.matchAll(/'(\/[^']*)'/g)].map((match) => match[1]!);
}

test("every web destination keeps the app chrome", () => {
  const surfaces = appSurfaces();
  assert.ok(surfaces.length > 0);
  const web = NAV_REGISTRY.filter((entry) => entry.surfaces.some((s) => s.startsWith("web")));
  const orphans = web
    .map((entry) => entry.paths.web)
    .filter((path): path is string => path !== null)
    .filter((path) => !surfaces.some((p) => path === p || path.startsWith(`${p}/`)));
  assert.deepEqual(
    orphans,
    [],
    `missing from APP_SURFACES in apps/web/src/components/site-chrome.tsx: ${orphans.join(", ")}. ` +
      "A signed-in member clicking these lands on the marketing site.",
  );
});
