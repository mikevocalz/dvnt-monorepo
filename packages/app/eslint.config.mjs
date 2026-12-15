// Boundary and no-cycle lint for @dvnt/app, on top of the shared base.
//
// The boundary rules encode docs/structure-target.md and the "Boundaries"
// section of docs/code-standards.md. Cycle detection uses eslint-plugin-import
// with eslint-import-resolver-typescript so the `@dvnt/app/*` alias resolves.

import path from "node:path";
import { fileURLToPath } from "node:url";
import importPlugin from "eslint-plugin-import";
import noBarrelFiles from "eslint-plugin-no-barrel-files";

import base, {
  TS_FILES,
  debt,
  inertPlugin,
  staleDirectivesAsWarnings,
} from "../../eslint.config.base.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default [
  ...base,
  ...debt([
    "@typescript-eslint/no-explicit-any",
    "no-console",
    "@typescript-eslint/no-unused-vars",
    "@typescript-eslint/no-require-imports",
    "no-empty",
    "prefer-const",
    "@typescript-eslint/ban-ts-comment",
    "no-control-regex",
    "react-hooks/rules-of-hooks",
    "@typescript-eslint/no-unused-expressions",
    "no-regex-spaces",
    "@typescript-eslint/no-this-alias",
    "no-case-declarations",
    "no-misleading-character-class",
    "no-redeclare",
    "no-useless-escape",
    "no-useless-catch",
  ]),
  // Most inline directives here name rules that only the Next.js and Expo app
  // configs run, so this config cannot tell a stale one from a live one.
  staleDirectivesAsWarnings,
  {
    ignores: ["assets/**"],
  },
  {
    files: TS_FILES,
    // These plugins belong to the Next.js and Expo app configs; they are named
    // here only so inline directives for their rules resolve.
    plugins: {
      import: importPlugin,
      "@next/next": inertPlugin,
      "jsx-a11y": inertPlugin,
      "react-compiler": inertPlugin,
      "@eslint-react": inertPlugin,
      "@definitelytyped": inertPlugin,
    },
    settings: {
      "import/resolver": {
        typescript: {
          project: path.join(__dirname, "tsconfig.json"),
        },
      },
    },
    rules: {
      // `ignoreExternal` keeps the graph walk inside the workspace: cycles in
      // node_modules are not ours to fix and tripling the walk buys nothing.
      "import/no-cycle": ["error", { ignoreExternal: true }],

      // Ownership, not route-through-barrel (docs/barrels-decision.md). Tree
      // shaking is off in this repo, so Metro evaluates every module behind a
      // barrel before the one asked for returns. The ban therefore covers
      // other features' internals only; a feature may deep-import its own tree
      // through relative paths, and `@dvnt/app/lib/*` and `@dvnt/ui` stay open.
      //
      // `warn` while existing cross-feature deep imports remain, mostly from
      // features/routes; the call / Sneaky Lynk separation below stays `error`.
      "no-restricted-imports": [
        "warn",
        {
          patterns: [
            {
              group: [
                "@dvnt/app/features/*/api/**",
                "@dvnt/app/features/*/hooks/**",
                "@dvnt/app/features/*/stores/**",
                "@dvnt/app/features/*/ui/**",
                "@dvnt/app/features/*/components/**",
                "@dvnt/app/features/*/screens/**",
                "@dvnt/app/features/*/types/**",
              ],
              message:
                "Don't reach into another feature's internals — import its public surface (@dvnt/app/features/<feature>) or, on a hot path, the specific module you need from your OWN feature. See docs/barrels-decision.md.",
            },
          ],
        },
      ],
    },
  },

  // Calls and Sneaky Lynk share no code by design (room_kind splits them at
  // the data layer too), so even the public barrel of one is off limits to the
  // other, not just its internals.
  {
    files: ["features/sneaky-lynk/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@dvnt/app/features/call",
                "@dvnt/app/features/call/**",
                "@dvnt/app/features/calls",
                "@dvnt/app/features/calls/**",
              ],
              message: "Sneaky Lynk and the call stack are separate — no cross-imports.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["features/call/**/*.{ts,tsx}", "features/calls/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@dvnt/app/features/sneaky-lynk", "@dvnt/app/features/sneaky-lynk/**"],
              message: "The call stack and Sneaky Lynk are separate — no cross-imports.",
            },
          ],
        },
      ],
    },
  },

  // No new barrel files on the surfaces that decide first paint. `warn`
  // because barrels already exist on these paths and their importers would all
  // need rewriting before the saving has been measured.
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
];
