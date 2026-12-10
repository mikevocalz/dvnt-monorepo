#!/usr/bin/env node
// Proof that NYC-Tron UI components are styled on the Next (webpack) build.
//
// Tron puts Tailwind classes on React Native primitives through `className`.
// The app-wide `react-native$` alias (apps/web/src/platform/react-native-web.ts)
// drops that prop, so next.config.ts adds a rule scoped to node_modules/@nyc-tron
// that resolves `react-native` to a class-forwarding build instead.
//
// What this script does, with the real pieces:
//   1. Compiles apps/web/src/app/(frontend)/globals.css with @tailwindcss/postcss
//      (the app's own PostCSS plugin), so the CSS is what Next would serve.
//   2. Bundles a page that renders Tron's Button with webpack, using the SAME
//      rule object next.config.ts pushes (apps/web/src/platform/tron-webpack-rule.js)
//      and the same global alias.
//   3. Bundles the page again WITHOUT the rule, as the control: it must come
//      out unstyled, or the bridge is not what styles the first one.
//   4. Opens both in system Chrome and reads computed colours.
//
// Without a browser (playwright-core or Chrome missing) step 4 is replaced by a
// server render that asserts the DOM class list, and the script says so.
//
// NOT covered: `next build` itself, the app's layouts, hydration, any Tron
// component other than Button and the semantic elements rendered here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "apps/web");
const { tronReactNativeRule, TRON_MODULE } = require(
  path.join(WEB, "src/platform/tron-webpack-rule.js"),
);

const PRIMARY = "rgb(55, 158, 216)"; // --color-primary  #379ED8
const ON_PRIMARY = "rgb(6, 7, 13)"; // --color-on-primary #06070D
const TRANSPARENT = "rgba(0, 0, 0, 0)";

const fromWeb = (id) => require(require.resolve(id, { paths: [WEB, ROOT] }));

async function buildCss() {
  const input = path.join(WEB, "src/app/(frontend)/globals.css");
  const postcss = fromWeb("postcss");
  const tailwind = fromWeb("@tailwindcss/postcss");
  const result = await postcss([tailwind({ base: path.dirname(input) })]).process(
    fs.readFileSync(input, "utf8"),
    { from: input },
  );
  return result.css;
}

/** webpack has no TypeScript loader here; esbuild strips the types. */
function writeTsLoader(dir) {
  const file = path.join(dir, "ts-loader.cjs");
  fs.writeFileSync(
    file,
    `const esbuild = require(${JSON.stringify(require.resolve("esbuild", { paths: [ROOT] }))});
module.exports = function (source) {
  return esbuild.transformSync(source, {
    loader: this.resourcePath.endsWith("x") ? "tsx" : "ts",
    format: "esm",
    jsx: "automatic",
    sourcefile: this.resourcePath,
  }).code;
};
`,
  );
  return file;
}

const ENTRY = `
import { createElement as h } from "react";
import { Button } from "@nyc-tron/ui/components/Button";
import { Main, Heading } from "@nyc-tron/ui/components/html";

export function Fixture() {
  return h(Main, { className: "bg-surface-sunken p-4", "data-testid": "main" },
    h(Heading, { level: 2, className: "text-text-muted", "data-testid": "heading" }, "Bridge"),
    h(Button, { title: "Get tickets", testID: "primary" }),
    h(Button, { title: "Delete", variant: "danger", testID: "danger" }),
  );
}
`;

const CLIENT = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { Fixture } from "./fixture.js";
createRoot(document.getElementById("root")).render(h(Fixture));
`;

const SERVER = `
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { Fixture } from "./fixture.js";
export const html = renderToString(h(Fixture));
`;

function bundle({ dir, entry, outfile, bridged, target }) {
  const webpack = fromWeb("webpack");
  const rules = [
    { test: /\.tsx?$/, use: [{ loader: writeTsLoader(dir) }] },
    // react-native-web and Tron publish ESM without file extensions settled the
    // way webpack's strict ESM mode wants; Next relaxes this the same way.
    { test: /\.m?js$/, resolve: { fullySpecified: false } },
  ];
  if (bridged) rules.push(tronReactNativeRule(WEB));

  const compiler = webpack({
    mode: "development",
    devtool: false,
    context: ROOT,
    target,
    entry,
    output: {
      path: path.dirname(outfile),
      filename: path.basename(outfile),
      ...(target === "node" ? { library: { type: "commonjs2" } } : {}),
    },
    resolve: {
      modules: [path.join(WEB, "node_modules"), path.join(ROOT, "node_modules")],
      extensions: [".web.ts", ".web.tsx", ".web.js", ".ts", ".tsx", ".js", ".mjs"],
      conditionNames:
        target === "node" ? ["node", "import", "require", "default"] : ["browser", "import", "require", "default"],
      // Same global alias as next.config.ts.
      alias: {
        "react-native$": path.join(WEB, "src/platform/react-native-web.ts"),
      },
    },
    module: { rules },
    plugins: [
      new webpack.DefinePlugin({
        __DEV__: "false",
        "process.env.NODE_ENV": JSON.stringify("development"),
        "process.env.EXPO_OS": JSON.stringify("web"),
        global: "globalThis",
      }),
    ],
    performance: { hints: false },
  });

  return new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error) return reject(error);
      if (stats.hasErrors()) {
        return reject(new Error(stats.toString({ all: false, errors: true })));
      }
      // Which file did Tron's `react-native` import resolve to?
      const resolved = new Set();
      for (const mod of stats.compilation.modules) {
        const resource = mod.resource;
        if (!resource || !TRON_MODULE.test(resource)) continue;
        for (const dep of mod.dependencies) {
          if (dep.request !== "react-native") continue;
          const target = stats.compilation.moduleGraph.getModule(dep);
          if (target?.resource) resolved.add(path.relative(ROOT, target.resource));
        }
      }
      resolve([...resolved].sort());
    });
  });
}

function assertForwarder() {
  // Node strips the types; the module has no imports.
  const { forwardClassName } = require(path.join(WEB, "src/platform/tron-class-name.ts"));

  const plain = forwardClassName({ id: "a", style: { top: 1 } });
  assert.deepEqual(plain, { id: "a", style: { top: 1 } }, "no class name: props untouched");

  const withClass = forwardClassName({ className: "bg-primary px-4", style: { top: 1 } });
  assert.equal("className" in withClass, false, "className must not reach RNW");
  assert.deepEqual(withClass.style, [{ $$css: true, tw: "bg-primary px-4" }, { top: 1 }]);

  const pressable = forwardClassName({ className: "bg-primary", style: (s) => ({ opacity: s.pressed ? 0.5 : 1 }) });
  assert.equal(typeof pressable.style, "function", "a Pressable style callback stays a callback");
  assert.deepEqual(pressable.style({ pressed: true }), [{ $$css: true, tw: "bg-primary" }, { opacity: 0.5 }]);
}

function loadBrowser() {
  try {
    return fromWeb("playwright-core").chromium;
  } catch {
    return null;
  }
}

async function measure(chromium, css, bundleFile) {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.setContent(
      `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div></body></html>`,
    );
    await page.addScriptTag({ path: bundleFile });
    await page.waitForSelector('[data-testid="primary"]');
    const result = await page.evaluate(() => {
      const style = (el) => getComputedStyle(el);
      const read = (testId) => {
        const root = document.querySelector(`[data-testid="${testId}"]`);
        const label = [...root.querySelectorAll("*")].find((el) => el.children.length === 0 && el.textContent.trim());
        return {
          tag: root.tagName.toLowerCase(),
          role: root.getAttribute("role"),
          classes: root.className,
          background: style(root).backgroundColor,
          radius: style(root).borderTopLeftRadius,
          flexDirection: style(root).flexDirection,
          minHeight: root.getBoundingClientRect().height,
          label: label.textContent,
          labelColor: style(label).color,
          labelWeight: style(label).fontWeight,
        };
      };
      const main = document.querySelector('[data-testid="main"]');
      const heading = document.querySelector('[data-testid="heading"]');
      return {
        primary: read("primary"),
        danger: read("danger"),
        main: { tag: main.tagName.toLowerCase(), background: style(main).backgroundColor },
        heading: { tag: heading.tagName.toLowerCase(), color: style(heading).color },
      };
    });
    assert.deepEqual(errors, [], "page errors");
    return result;
  } finally {
    await browser.close();
  }
}

(async () => {
  assertForwarder();
  console.log("ok   forwardClassName: $$css entry first, callback preserved, no-class passthrough");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tron-next-bridge-"));
  try {
    fs.writeFileSync(path.join(dir, "fixture.js"), ENTRY);
    fs.writeFileSync(path.join(dir, "client.js"), CLIENT);
    fs.writeFileSync(path.join(dir, "server.js"), SERVER);

    const css = await buildCss();
    for (const selector of [".bg-primary", ".text-on-primary", ".rounded-control", ".bg-surface-sunken", ".bg-danger"]) {
      assert.ok(css.includes(`${selector} {`) || css.includes(`${selector}{`), `${selector} missing from compiled globals.css`);
    }
    console.log(`ok   globals.css compiled (${css.length} bytes) with the Tron utilities`);

    const bridgedFile = path.join(dir, "out/bridged.js");
    const plainFile = path.join(dir, "out/plain.js");
    const bridgedResolved = await bundle({ dir, entry: path.join(dir, "client.js"), outfile: bridgedFile, bridged: true, target: "web" });
    const plainResolved = await bundle({ dir, entry: path.join(dir, "client.js"), outfile: plainFile, bridged: false, target: "web" });
    assert.deepEqual(bridgedResolved, ["apps/web/src/platform/react-native-web.tron.ts"], "with the rule, Tron's react-native is the forwarding build");
    assert.deepEqual(plainResolved, ["apps/web/src/platform/react-native-web.ts"], "without the rule, Tron's react-native is the app-wide alias");
    console.log("ok   webpack: Tron's `react-native` ->", bridgedResolved[0], "(control ->", plainResolved[0] + ")");

    const chromium = loadBrowser();
    const chromePresent = fs.existsSync("/usr/bin/google-chrome") || Boolean(process.env.CHROME_PATH);
    if (!chromium || !chromePresent) {
      // Fallback: no browser, so assert what reaches the DOM instead of what it paints.
      const serverFile = path.join(dir, "out/server.cjs");
      await bundle({ dir, entry: path.join(dir, "server.js"), outfile: serverFile, bridged: true, target: "node" });
      const { html } = require(serverFile);
      const button = /<[a-z]+[^>]*data-testid="primary"[^>]*>/.exec(html);
      assert.ok(button, "primary button not in server markup");
      for (const cls of ["bg-primary", "rounded-control", "text-on-primary"]) {
        assert.ok(new RegExp(`class="[^"]*\\b${cls}\\b`).test(button[0]), `${cls} not on the button element`);
      }
      console.log("ok   server render: Tron classes are on the DOM class list");
      console.log("NOTE no browser run: playwright-core or Chrome is missing, so computed colours were NOT measured.");
      return;
    }

    const bridged = await measure(chromium, css, bridgedFile);
    const plain = await measure(chromium, css, plainFile);

    assert.equal(bridged.primary.role, "button");
    assert.equal(bridged.primary.background, PRIMARY, "primary button background is the primary token");
    assert.equal(bridged.primary.labelColor, ON_PRIMARY, "primary button label is the on-primary token");
    assert.equal(bridged.primary.radius, "12px", "rounded-control is 12px");
    assert.equal(bridged.primary.flexDirection, "row", "Tailwind wins over RNW's column default");
    assert.ok(bridged.primary.minHeight >= 44, "button is at least 44px tall");
    assert.equal(bridged.danger.background, "rgb(239, 68, 68)", "danger button background is the danger token");
    assert.equal(bridged.danger.labelColor, ON_PRIMARY, "danger label is the on-danger token");
    assert.equal(bridged.main.tag, "main");
    assert.equal(bridged.main.background, "rgb(16, 17, 23)", "<main> takes bg-surface-sunken");
    assert.equal(bridged.heading.tag, "h2");
    assert.equal(bridged.heading.color, "rgb(155, 156, 158)", "<h2> takes text-text-muted");

    // The control: same page, same CSS, no rule.
    assert.equal(plain.primary.background, TRANSPARENT, "without the bridge the button has no background");
    assert.notEqual(plain.primary.labelColor, ON_PRIMARY, "without the bridge the label is not the token colour");

    console.log("ok   Chrome, bridged :", JSON.stringify(bridged.primary));
    console.log("ok   Chrome, control :", JSON.stringify({ background: plain.primary.background, labelColor: plain.primary.labelColor, classes: plain.primary.classes }));
    console.log("ok   Chrome, semantic:", JSON.stringify({ main: bridged.main, heading: bridged.heading, danger: { background: bridged.danger.background, labelColor: bridged.danger.labelColor } }));
    console.log("PASS tron next bridge (system Chrome)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
