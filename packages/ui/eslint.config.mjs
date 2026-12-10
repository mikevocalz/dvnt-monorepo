import expoConfig from "eslint-config-expo/flat.js";

import {
  inertPlugin,
  presetDebt,
  presetOverlay,
  staleDirectivesAsWarnings,
} from "../../eslint.config.base.mjs";

export default [
  ...expoConfig,
  ...presetOverlay,
  {
    // Components rendered by the Next.js app carry `@next/next` directives;
    // the plugin itself runs in apps/web.
    plugins: { "@next/next": inertPlugin },
  },
  // An inert rule never reports, so its directives always look unused here.
  staleDirectivesAsWarnings,
  {
    // The design system is a leaf: it may never import packages/app or any
    // app, or the dependency graph between the two packages becomes a cycle.
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@dvnt/app", "@dvnt/app/**"],
              message:
                "packages/ui must never import packages/app — it is a leaf design system. Invert the dependency or promote the shared type. See docs/code-standards.md §Boundaries.",
            },
          ],
        },
      ],
    },
  },
  ...presetDebt([
    "@typescript-eslint/no-explicit-any",
    "react-hooks/refs",
    "@typescript-eslint/no-unused-vars",
    "@typescript-eslint/ban-ts-comment",
    "react-hooks/use-memo",
    "no-undef",
    "react-hooks/preserve-manual-memoization",
    "react-hooks/set-state-in-effect",
  ]),
];
