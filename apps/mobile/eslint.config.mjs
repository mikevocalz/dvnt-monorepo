import expoConfig from "eslint-config-expo/flat.js";

import { presetDebt, presetOverlay } from "../../eslint.config.base.mjs";

export default [
  ...expoConfig,
  ...presetOverlay,
  {
    // Edge functions are Deno programs: URL imports and the `Deno` global are
    // unresolvable to a Node-based ESLint, so every file reports false errors.
    ignores: ["supabase/functions/**"],
  },
  ...presetDebt([
    "@typescript-eslint/no-explicit-any",
    "no-console",
    "import/export",
    "@typescript-eslint/no-unused-vars",
    "no-undef",
    "react-hooks/preserve-manual-memoization",
    "react-hooks/refs",
    "@typescript-eslint/ban-ts-comment",
    "no-dupe-keys",
    "react-hooks/set-state-in-effect",
  ]),
];
