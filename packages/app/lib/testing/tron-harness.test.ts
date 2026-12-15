/**
 * The shared script harness (scripts/lib/tron-harness.cjs) decides what
 * "the real module" means for every mounted suite. These tests hold it to
 * that: the build it resolves, the modules it loads, and the refusal to use a
 * tarball that is not the one the lockfile pins.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { color, semantic } from "../theme/tokens.ts";

const require = createRequire(import.meta.url);
const tron = require("../../../../scripts/lib/tron-harness.cjs");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

test("a Tron specifier resolves through the package's export map, per platform", () => {
  const web = tron.resolveTron("@nyc-tron/ui/components/feedback/Spinner", "web");
  const native = tron.resolveTron("@nyc-tron/ui/components/feedback/Spinner", "native");
  assert.match(web, /Spinner\.web\.js$/);
  assert.match(native, /Spinner\.native\.js$/);
  assert.ok(fs.existsSync(web) && fs.existsSync(native));
  assert.throws(() => tron.resolveTron("@nyc-tron/ui/components/forge/Anything"), /does not export/);
});

test("only Tron and the modules built on it are loaded for real", () => {
  for (const specifier of ["@nyc-tron/core/folds", "@dvnt/app/lib/theme", "@dvnt/app/lib/theme/tokens", "@dvnt/app/lib/toast", "@dvnt/app/lib/confirm/confirm-store", "@dvnt/app/components/spinner-size"]) {
    assert.equal(tron.handles(specifier), true, specifier);
  }
  // Data and platform boundaries stay the harness's to stub.
  for (const specifier of ["@dvnt/app/lib/api/events", "@dvnt/app/lib/themes", "react-native", "sonner"]) {
    assert.equal(tron.handles(specifier), false, specifier);
  }
  assert.equal(tron.resolveApp("@dvnt/app/lib/theme"), path.join(tron.ROOT, "packages/app/lib/theme/index.ts"));
  assert.equal(tron.resolveApp("@dvnt/app/lib/does-not-exist"), null);
});

test("the loader returns the shipped theme and renders Tron's own Spinner", () => {
  const loader = tron.createLoader({ platform: "web" });
  const theme = loader.require("@dvnt/app/lib/theme");
  assert.equal(theme.color.violet, color.violet);
  assert.equal(theme.semantic.text, semantic.text);

  const { Spinner } = loader.require("@nyc-tron/ui/components/feedback/Spinner");
  const html = renderToStaticMarkup(React.createElement(Spinner, { label: "Loading tickets" }));
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-label="Loading tickets"/);
  assert.match(html, /aria-busy="true"/);
  assert.throws(() => renderToStaticMarkup(React.createElement(Spinner, { size: "huge" })), RangeError);
});

test("a harness react-native stub is what Tron renders through, where the stub has the member", () => {
  const ActivityIndicator = () => React.createElement("i", { "data-stub": "indicator" });
  const loader = tron.createLoader({ platform: "web", reactNative: { ActivityIndicator } });
  const { Spinner } = loader.require("@nyc-tron/ui/components/feedback/Spinner");
  assert.equal(renderToStaticMarkup(React.createElement(Spinner, {})), '<i data-stub="indicator"></i>');
  // Members the stub leaves out come from the DOM-backed surface.
  const { Button } = loader.require("@nyc-tron/ui/components/Button");
  assert.match(renderToStaticMarkup(React.createElement(Button, { onPress() {} }, "Save")), /^<button type="button"/);
});

test("toasts raised through the real facade are recorded in order with their tone", () => {
  const loader = tron.createLoader({ platform: "web" });
  const toastModule = loader.require("@dvnt/app/lib/toast");
  const recorded = tron.recordToasts(toastModule);
  toastModule.toast.success("Saved", { description: "Your changes are live." });
  toastModule.toast.error("Refund failed");
  toastModule.toast.success("   ");
  assert.deepEqual(recorded.shown, [
    { tone: "success", title: "Saved", description: "Your changes are live." },
    { tone: "danger", title: "Refund failed", description: undefined },
  ]);
  recorded.clear();
  assert.deepEqual(recorded.shown, []);
});

test("the confirm driver answers the open question and waits for a queued one", async () => {
  const loader = tron.createLoader({ platform: "web" });
  const { confirm } = loader.require("@dvnt/app/lib/confirm");
  const driver = tron.confirmDriver(loader.require("@dvnt/app/lib/confirm/confirm-store"));
  assert.equal(driver.openConfirm(), null);
  assert.throws(() => driver.answerOpenConfirm(true), /No confirmation is open/);

  const first = confirm({ title: "Delete this post?", confirmLabel: "Delete post", destructive: true });
  const asked = driver.answerOpenConfirm(true);
  assert.equal(asked.title, "Delete this post?");
  assert.equal(asked.destructive, true);
  assert.equal(await first, true);

  // Asked while the first dialog is still dismissing: queued, then presented.
  const second = confirm({ title: "Are you sure?", confirmLabel: "Yes" });
  assert.equal(driver.openConfirm(), null);
  const answered = await driver.answerNextConfirm(false);
  assert.equal(answered.title, "Are you sure?");
  assert.equal(await second, false);
  await assert.rejects(driver.answerNextConfirm(true, 20), /No confirmation was asked/);
});

test("a tarball that is not the one the lockfile pins is refused and never cached", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tron-harness-test-"));
  const saved = { dir: process.env.TRON_HARNESS_TARBALL_DIR, cache: process.env.TRON_HARNESS_CACHE };
  try {
    const tarballs = path.join(work, "tarballs");
    const cache = path.join(work, "cache");
    fs.mkdirSync(tarballs);
    const url: string = tron.tronSpecifiers()["@nyc-tron/core"];
    fs.writeFileSync(path.join(tarballs, path.basename(new URL(url).pathname)), "not the release");
    process.env.TRON_HARNESS_TARBALL_DIR = tarballs;
    process.env.TRON_HARNESS_CACHE = cache;
    assert.throws(() => tron.provision("@nyc-tron/core"), /does not match pnpm-lock\.yaml/);
    const cached = fs.existsSync(cache) ? fs.readdirSync(cache, { recursive: true }).filter((entry) => String(entry).endsWith("package.json")) : [];
    assert.deepEqual(cached, []);
    assert.throws(() => tron.provision("@nyc-tron/not-a-dependency"), /not a dependency of packages\/app/);
  } finally {
    if (saved.dir === undefined) delete process.env.TRON_HARNESS_TARBALL_DIR;
    else process.env.TRON_HARNESS_TARBALL_DIR = saved.dir;
    if (saved.cache === undefined) delete process.env.TRON_HARNESS_CACHE;
    else process.env.TRON_HARNESS_CACHE = saved.cache;
    fs.rmSync(work, { recursive: true, force: true });
  }
});
