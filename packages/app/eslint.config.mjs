// WS-6 boundary / no-cycle lint for @dvnt/app.
//
// These rules encode the §4 boundary contract from docs/structure-target.md and
// the "Boundaries" section of docs/code-standards.md. They are now `error`:
// the deep-import cleanup is complete — every cross-feature consumer imports
// a feature's public surface and no cycles remain — so the boundary is
// CI-enforced. Track the violation count with `pnpm --filter @dvnt/app lint`;
// it must stay at zero.
//
// Tooling note: implemented with eslint-plugin-import (already a devDependency)
// + core no-restricted-imports, resolving the `@dvnt/app/*` alias via
// eslint-import-resolver-typescript. dependency-cruiser was intentionally NOT
// added — it is not installed and eslint-plugin-import covers cycle detection
// without a new heavyweight dependency.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tsParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";
import noBarrelFiles from "eslint-plugin-no-barrel-files";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The app source carries hundreds of inline `eslint-disable` directives naming
// plugin rules (@typescript-eslint/*, @next/next/*, react-hooks/*, jsx-a11y/*,
// react-compiler/*, @eslint-react/*, @definitelytyped/*) that belong to the
// Next.js / Expo app configs, NOT to this focused boundary config. Left
// unregistered, ESLint reports each as a hard error ("Definition for rule ... was
// not found") and the build fails. We register a no-op shim so every such rule id
// RESOLVES (defined, but off) — the real Next/Expo configs still enforce them in
// their own trees; here we only care about the two boundary rules below.
const noopRule = { create: () => ({}) };
const shim = {
  rules: new Proxy(
    {},
    {
      get: () => noopRule,
      has: () => true,
    },
  ),
};

const INTERNALS = ["api", "hooks", "stores", "ui", "components", "screens", "types"];
const INTERNALS_MESSAGE =
  "Don't reach into another feature's internals. Import its public surface (@dvnt/app/features/<feature>, or a module at the feature root on a hot path). See docs/barrels-decision.md.";

// WS-1 (Phase-0 decision): Calls and Sneaky Lynk are separate stacks. Call and
// Lynk share no code by design (room_kind splits them at the data layer too),
// so the public barrel is banned as well as the internals.
const CALL_STACK = ["call", "calls"];
const ws1Ban = (banned, message) => ({
  group: banned.flatMap((f) => [`@dvnt/app/features/${f}`, `@dvnt/app/features/${f}/**`]),
  message,
});
const WS1 = {
  "sneaky-lynk": ws1Ban(CALL_STACK, "Sneaky Lynk and the call stack are separate (WS-1); no cross-imports."),
  call: ws1Ban(["sneaky-lynk"], "The call stack and Sneaky Lynk are separate (WS-1); no cross-imports."),
  calls: ws1Ban(["sneaky-lynk"], "The call stack and Sneaky Lynk are separate (WS-1); no cross-imports."),
};

function boundaryPatterns(owner) {
  const group = INTERNALS.map((dir) => `@dvnt/app/features/*/${dir}/**`);
  if (owner) group.push(`!@dvnt/app/features/${owner}/**`);
  const patterns = [{ group, message: INTERNALS_MESSAGE }];
  if (owner && WS1[owner]) patterns.push(WS1[owner]);
  return patterns;
}

function featureBoundaries() {
  const featuresDir = path.join(__dirname, "features");
  const features = fs
    .readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);
  const block = (owner, files) => ({
    files,
    rules: { "no-restricted-imports": ["error", { patterns: boundaryPatterns(owner) }] },
  });
  return [
    ...features.map((owner) => block(owner, [`features/${owner}/**/*.{ts,tsx}`])),
    // Native screens belong to the feature they render; docs/structure-target.md
    // §3 targets features/<x>/screens(.web/.native) for them. Until they move,
    // they live in the router tree, so a route directory named after a feature
    // (routes/screens/(protected)/sneaky-lynk, routes/screens/settings, ...) is
    // that feature's code. Listed after the feature blocks so it overrides the
    // routes feature's own block.
    ...routeDirsByFeature(path.join(featuresDir, "routes", "screens"), new Set(features)).map(
      ([owner, dir]) => block(owner, [`features/routes/screens/${dir}/**/*.{ts,tsx}`]),
    ),
  ];
}

function routeDirsByFeature(root, features, rel = "") {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const dir = rel ? `${rel}/${entry.name}` : entry.name;
    if (features.has(entry.name)) return [[entry.name, dir]];
    return routeDirsByFeature(root, features, dir);
  });
}

export default [
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "build/**",
      ".turbo/**",
      ".expo/**",
      "android/**",
      "ios/**",
      "modules/**/android/**",
      "modules/**/ios/**",
      "assets/**",
      "**/*.d.ts",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    // Pre-existing inline disable directives target the app's Next/Expo configs,
    // not this boundary pass — don't flag them as unused here.
    linterOptions: {
      reportUnusedDisableDirectives: "off",
    },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      import: importPlugin,
      "@typescript-eslint": shim,
      "@next/next": shim,
      "react-hooks": shim,
      "jsx-a11y": shim,
      "react-compiler": shim,
      "@eslint-react": shim,
      "@definitelytyped": shim,
    },
    settings: {
      "import/resolver": {
        typescript: {
          project: path.join(__dirname, "tsconfig.json"),
        },
      },
    },
    rules: {
      // (a) Cycle ban. Circular imports are the direct symptom of the
      // cross-root tangle WS-6 is unwinding. `ignoreExternal` keeps the graph
      // walk inside the workspace (fast; node_modules cycles are not our bug).
      "import/no-cycle": ["error", { ignoreExternal: true }],

      // (c) Ownership, not route-through-barrel (docs/barrels-decision.md §3).
      // A file outside a feature may not import another feature's internals
      // (api/hooks/stores/ui/components/screens/types) through the alias; it
      // uses the feature's public surface: its barrel or a module at the
      // feature root. Tree shaking is off in this repo (it needs
      // EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH + EXPO_UNSTABLE_TREE_SHAKING, neither
      // set), so a barrel import evaluates every module behind it. On a hot
      // path, take a root module instead of the barrel. Relative imports are
      // not matched here. Files inside a feature get their own copy of this
      // rule from featureBoundaries() below.
      "no-restricted-imports": ["error", { patterns: boundaryPatterns() }],
    },
  },

  // A feature may import its own internals by any path, deep or not
  // (docs/barrels-decision.md §3), so each feature's block re-permits its own
  // tree. Flat config replaces a rule's options instead of merging them, so
  // these blocks also carry the WS-1 call/Lynk ban for the features it covers.
  ...featureBoundaries(),

  // ── Zustand only: no component state in route screens ──────────────────────
  // Screen and component state lives in Zustand stores (module stores, or
  // per-instance ones from lib/stores/scoped-store.ts). features/routes has no
  // useState/useReducer left, so this keeps it that way. It covers only routes
  // while the other Zustand lanes finish their trees; widen `files` as each
  // lands. no-restricted-syntax, not no-restricted-imports: the feature blocks
  // above own no-restricted-imports, and flat config would replace their
  // options instead of adding to them.
  {
    files: ["features/routes/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name=/^use(State|Reducer)$/]",
          message:
            "Zustand only: keep this state in a store (lib/stores/scoped-store.ts for per-instance state), not useState/useReducer.",
        },
        {
          selector: "MemberExpression[property.name=/^use(State|Reducer)$/]",
          message:
            "Zustand only: keep this state in a store (lib/stores/scoped-store.ts for per-instance state), not React.useState/useReducer.",
        },
      ],
    },
  },

  // ── Hot paths: no NEW barrel files (docs/barrels-decision.md, option c) ────
  // Tree shaking is off in this repo (verified against installed Expo source —
  // it needs EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH + EXPO_UNSTABLE_TREE_SHAKING,
  // neither set), so every module behind a barrel is bundled AND evaluated
  // before the one you asked for returns. On the surfaces that decide first
  // paint, that lands straight on TTI.
  //
  // `warn`, not `error`, on purpose: 7 barrels already exist on these paths
  // (events 2, video 2, ticket 3). Failing on them today would break the
  // "app lint exit 0" gate and force a rewrite of every importer before WS-7
  // has measured whether it's worth it. Those 7 ARE the measurement targets —
  // WS-7 confirms or refutes the saving, and this flips to error or comes out.
  {
    files: [
      "components/feed/**/*.{ts,tsx}",
      "features/events/**/*.{ts,tsx}",
      "features/video/**/*.{ts,tsx}",
      "features/call/**/*.{ts,tsx}",
      "features/ticket/**/*.{ts,tsx}",
    ],
    plugins: { "no-barrel-files": noBarrelFiles },
    rules: {
      "no-barrel-files/no-barrel-files": "warn",
    },
  },
];
